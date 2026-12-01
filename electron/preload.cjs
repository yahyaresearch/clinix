'use strict';

const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('clinixDesktop', {
  platform: process.platform,
  runtime: 'electron',
  version: process.versions.electron || 'unknown',
  nodeVersion: process.versions.node,
  printClinicalSummary: () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  },
});
