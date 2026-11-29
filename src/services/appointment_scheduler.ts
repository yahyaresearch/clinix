import { randomUUID } from 'node:crypto';
import type { ExtendedClinicalRepository } from '../repositories/extended_repo.ts';
import type {
  AppointmentPriority,
  AppointmentRecord,
  DoctorScheduleRecord,
  RebookingQueueItem,
} from '../types.ts';

export class AppointmentConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppointmentConflictError';
  }
}

export interface GeneratedTimeSlot {
  clinicianId: string;
  clinicianName: string;
  department: string;
  startAt: string;
  endAt: string;
  available: boolean;
}

function parseHhMmToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  return Number(hStr) * 60 + Number(mStr);
}

function toIsoAtUtcMinutes(dateYmd: string, totalMinutes: number): string {
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${dateYmd}T${hh}:${mm}:00Z`;
}

/**
 * Manages clinician availability schedules, slot generation with mandatory turnaround
 * buffer enforcement, and emergency preemption with displaced-patient rebooking.
 */
export class AppointmentSchedulerService {
  private readonly repo: ExtendedClinicalRepository;

  constructor(repo: ExtendedClinicalRepository) {
    this.repo = repo;
  }

  public registerDoctorSchedule(params: {
    clinicianId: string;
    clinicianName: string;
    department: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    slotMinutes: number;
    bufferMinutes: number;
  }): DoctorScheduleRecord {
    const schedule: DoctorScheduleRecord = { id: randomUUID(), ...params, active: true };
    this.repo.insertDoctorSchedule(schedule);
    return schedule;
  }

  public generateSlots(clinicianId: string, dateYmd: string): GeneratedTimeSlot[] {
    const dayOfWeek = new Date(`${dateYmd}T00:00:00Z`).getUTCDay();
    const schedules = this.repo.listDoctorSchedules(clinicianId).filter((s) => s.dayOfWeek === dayOfWeek && s.active);
    const activeAppointments = this.repo
      .listAppointments(clinicianId)
      .filter((a) => (a.status === 'BOOKED' || a.status === 'REBOOKED') && a.startAt.startsWith(dateYmd));

    const slots: GeneratedTimeSlot[] = [];
    for (const sched of schedules) {
      const startMin = parseHhMmToMinutes(sched.startTime);
      const endMin = parseHhMmToMinutes(sched.endTime);
      const bufferMs = sched.bufferMinutes * 60_000;

      for (let cursor = startMin; cursor + sched.slotMinutes <= endMin; cursor += sched.slotMinutes + sched.bufferMinutes) {
        const startAt = toIsoAtUtcMinutes(dateYmd, cursor);
        const endAt = toIsoAtUtcMinutes(dateYmd, cursor + sched.slotMinutes);
        const slotStartMs = Date.parse(startAt);
        const slotEndMs = Date.parse(endAt);

        const conflicts = activeAppointments.some((appt) => {
          const apptStartMs = Date.parse(appt.startAt);
          const apptEndMs = Date.parse(appt.endAt);
          return slotStartMs < apptEndMs + bufferMs && slotEndMs + bufferMs > apptStartMs;
        });

        slots.push({
          clinicianId: sched.clinicianId, clinicianName: sched.clinicianName,
          department: sched.department, startAt, endAt, available: !conflicts,
        });
      }
    }
    return slots;
  }

  public bookAppointment(params: {
    patientId: string;
    clinicianId: string;
    department: string;
    startAtIso: string;
    endAtIso: string;
    priority: AppointmentPriority;
    reason: string;
    actorId: string;
    actorRole: string;
    allowEmergencyPreemption?: boolean;
    createdAtIso?: string;
  }): { appointment: AppointmentRecord; displacedAppointments: AppointmentRecord[]; rebookingItems: RebookingQueueItem[] } {
    const storage = this.repo.getStorage();
    const createdAt = params.createdAtIso ?? new Date().toISOString();
    const startMs = Date.parse(params.startAtIso);
    const endMs = Date.parse(params.endAtIso);
    if (!(endMs > startMs)) throw new AppointmentConflictError('Appointment end time must be after start time');

    return storage.transaction(() => {
      if (!storage.getPatient(params.patientId)) throw new Error(`Unknown patient ${params.patientId}`);

      const dayOfWeek = new Date(startMs).getUTCDay();
      const schedules = this.repo.listDoctorSchedules(params.clinicianId).filter((s) => s.dayOfWeek === dayOfWeek && s.active);
      const bufferMinutes = schedules[0]?.bufferMinutes ?? 5;
      const bufferMs = bufferMinutes * 60_000;

      if (params.priority !== 'EMERGENCY' && schedules.length > 0) {
        const startMin = new Date(startMs).getUTCHours() * 60 + new Date(startMs).getUTCMinutes();
        const endMin = new Date(endMs).getUTCHours() * 60 + new Date(endMs).getUTCMinutes();
        const insideSchedule = schedules.some((s) => startMin >= parseHhMmToMinutes(s.startTime) && endMin <= parseHhMmToMinutes(s.endTime));
        if (!insideSchedule) {
          throw new AppointmentConflictError(`Requested slot ${params.startAtIso}..${params.endAtIso} is outside ${params.clinicianId} hours`);
        }
      }

      const overlapping = this.repo
        .listAppointments(params.clinicianId)
        .filter((a) => (a.status === 'BOOKED' || a.status === 'REBOOKED') && startMs < Date.parse(a.endAt) + bufferMs && endMs + bufferMs > Date.parse(a.startAt));

      const displacedAppointments: AppointmentRecord[] = [];
      const rebookingItems: RebookingQueueItem[] = [];
      const newApptId = randomUUID();

      if (overlapping.length > 0) {
        if (!(params.priority === 'EMERGENCY' && Boolean(params.allowEmergencyPreemption))) {
          throw new AppointmentConflictError(`Clinician ${params.clinicianId} has ${overlapping.length} conflict(s) within ${bufferMinutes}m buffer`);
        }
        const blockingEmergency = overlapping.find((a) => a.priority === 'EMERGENCY');
        if (blockingEmergency) throw new AppointmentConflictError(`Cannot preempt existing EMERGENCY appointment ${blockingEmergency.id}`);

        for (const conflict of overlapping) {
          this.repo.updateAppointmentStatus(conflict.id, 'DISPLACED', newApptId);
          displacedAppointments.push({ ...conflict, status: 'DISPLACED', displacedByAppointmentId: newApptId });
          const queueItem: RebookingQueueItem = {
            id: randomUUID(), displacedAppointmentId: conflict.id, patientId: conflict.patientId,
            originalClinicianId: conflict.clinicianId, priorityRank: conflict.priority === 'URGENT' ? 1 : 2,
            status: 'PENDING', rebookedAppointmentId: null, createdAt, resolvedAt: null,
          };
          this.repo.insertRebookingQueueItem(queueItem);
          rebookingItems.push(queueItem);
          storage.logClinicalEvent({
            patientId: conflict.patientId, actorId: params.actorId, actorRole: params.actorRole,
            action: 'APPOINTMENT_DISPLACED', resourceType: 'APPOINTMENT', resourceId: conflict.id,
            details: { displacedByAppointmentId: newApptId, queueItemId: queueItem.id, reason: params.reason },
            recordedAt: createdAt,
          });
        }
      }

      const appointment: AppointmentRecord = {
        id: newApptId, patientId: params.patientId, clinicianId: params.clinicianId, department: params.department,
        startAt: params.startAtIso, endAt: params.endAtIso, priority: params.priority, status: 'BOOKED',
        displacedByAppointmentId: null, reason: params.reason, createdBy: params.actorId, createdAt,
      };
      this.repo.insertAppointment(appointment);
      storage.logClinicalEvent({
        patientId: params.patientId, actorId: params.actorId, actorRole: params.actorRole,
        action: displacedAppointments.length > 0 ? 'APPOINTMENT_EMERGENCY_PREEMPT' : 'APPOINTMENT_BOOKED',
        resourceType: 'APPOINTMENT', resourceId: appointment.id,
        details: { clinicianId: params.clinicianId, priority: params.priority, displacedCount: displacedAppointments.length },
        recordedAt: createdAt,
      });

      return { appointment, displacedAppointments, rebookingItems };
    });
  }

  public processRebookingQueue(params: {
    clinicianId: string;
    targetDateYmd: string;
    actorId: string;
    actorRole: string;
    processedAtIso?: string;
  }): AppointmentRecord[] {
    const processedAt = params.processedAtIso ?? new Date().toISOString();
    const pending = this.repo.listRebookingQueue('PENDING').filter((item) => item.originalClinicianId === params.clinicianId);
    const rebooked: AppointmentRecord[] = [];

    for (const item of pending) {
      const openSlot = this.generateSlots(params.clinicianId, params.targetDateYmd).find((s) => s.available);
      if (!openSlot) break;

      const newAppt: AppointmentRecord = {
        id: randomUUID(), patientId: item.patientId, clinicianId: openSlot.clinicianId,
        department: openSlot.department, startAt: openSlot.startAt, endAt: openSlot.endAt,
        priority: item.priorityRank === 1 ? 'URGENT' : 'ROUTINE', status: 'REBOOKED',
        displacedByAppointmentId: null, reason: `Auto-rebooked after displacement (${item.displacedAppointmentId})`,
        createdBy: params.actorId, createdAt: processedAt,
      };

      this.repo.getStorage().transaction(() => {
        this.repo.insertAppointment(newAppt);
        this.repo.resolveRebookingQueueItem(item.id, newAppt.id, processedAt);
        this.repo.getStorage().logClinicalEvent({
          patientId: item.patientId, actorId: params.actorId, actorRole: params.actorRole,
          action: 'APPOINTMENT_REBOOKED', resourceType: 'APPOINTMENT', resourceId: newAppt.id,
          details: { queueItemId: item.id, startAt: newAppt.startAt }, recordedAt: processedAt,
        });
      });
      rebooked.push(newAppt);
    }
    return rebooked;
  }
}
