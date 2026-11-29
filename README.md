# clinix

Hospital & diagnostic clinical engine implementing inpatient bed/ward state transitions, age/sex-stratified lab reference range flagging with delta alerts, pharmacy drug-interaction & allergy screening, and persistent PHI audit logging.

## Running Tests

```bash
npm test
```

## Containerized Verification

```bash
docker build -t clinix-test .
docker run --rm clinix-test
```

