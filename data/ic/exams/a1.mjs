export default {
  id: 'A1',
  questionCount: 4,
  dependsOn: ['shared-baseline'],

  registerWitnesses(w, sql) {
    const { resources, flash } = sql;
    w.add('A1-001', resources('HuaweiStorageDevice', `${flash} AND d.version LIKE '%1.1.0.SPH8%'`), 2);
    w.extra('A1-001', resources('HuaweiStorageDevice', `${flash} AND d.version NOT LIKE '%1.1.0.SPH8%'`));
    w.add('A1-002', resources('FCSwitchDevice', "d.ipAddress!=''"));
    w.extra('A1-002', resources('FCSwitchDevice', "d.ipAddress='' OR d.ipAddress IS NULL"));
    w.add('A1-003', resources('EntPonElement', "d.classification='ne.category.pon.onu' AND d.productName='HG8245H'"), 10);
    w.add('A1-004', resources('FCSwitchDevice', 'd.totalCapacity*1024 < 15176500772864'), 1, '裸容量口径需澄清；总容量作为解释时须明确，并将 MB 转为 KB');
  },

  counterexamples: [
    { questionId: 'A1-001', checkIndex: 0, sql: "UPDATE HuaweiStorageDevice SET version='nonmatching' WHERE subClassName='EnterpriseStorage'", sharedFixture: true },
  ],
};
