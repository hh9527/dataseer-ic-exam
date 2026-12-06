import assert from 'node:assert/strict';
import test from 'node:test';
import { categoryValue, tenantLayout, tenantPresentation } from '../data/ic/icloud-category-profiles.mjs';
import { alarmEvent } from '../data/ic/icloud-alarm-profiles.mjs';

test('租户分层和命名', () => {
  const largeTenants = tenantLayout(150, 20260926, 30);
  assert.equal(new Set(largeTenants.assignments).size, 30);
  assert.deepEqual(largeTenants.tiers.map(tier => largeTenants.assignments.filter(index =>
    index >= tier.tenantStart && index < tier.tenantStart + tier.tenants).length), [90,45,15]);
  assert.throws(() => tenantLayout(12, 1, 0), /tenants/);
  assert.equal(new Set(Array.from({length:30}, (_,i) => tenantPresentation(i).name)).size,30);
});

test('无源分光器只产生光路告警', () => {
  for (let i=0; i<100; i++) {
    const name = alarmEvent({MECATEGORY:'EntPonElement', METYPE:'ne.category.pon.spl', ports:[]},1,false,i/100,i/100);
    assert.ok(!/CPU|内存|温度|离线/.test(name), 'Passive splitters only have optical-path scenarios');
  }
});

test('厂商分布随 seed 确定性变化', () => {
  const vendors = seed => Array.from({length:36},(_,i)=>categoryValue('EntNetworkElementView','manufacturer',i,seed));
  assert.deepEqual(vendors(100),vendors(100));
  assert.notDeepEqual(vendors(100),vendors(101),'Changing seed changes category assignments');
});
