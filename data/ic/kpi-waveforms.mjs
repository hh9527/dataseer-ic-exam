import { categoryRandom } from './icloud-category-profiles.mjs';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const smooth = x => { const t=clamp(x,0,1); return t*t*(3-2*t); };
const ramp = (x, start, end) => smooth((x-start)/(end-start));
function randomAt(seed, index) {
  let x=(seed ^ Math.imul(index|0,0x9e3779b1))>>>0;
  x=Math.imul(x^(x>>>16),0x7feb352d);
  x=Math.imul(x^(x>>>15),0x846ca68b);
  return ((x^(x>>>16))>>>0)/4294967296;
}

// Two layers: a broad local-business-day envelope plus seeded irregular jitter.
// Parameters are prepared once per series; no trigonometric template is used.
export function createKpiWaves(seed) {
  const cache=new Map();
  return (table, column, resource) => {
    const key=JSON.stringify([table,column,resource]);
    if(cache.has(key))return cache.get(key);
    const draw=name=>categoryRandom(seed,table,resource,`${column}:${name}`);
    const phase=(draw('phase')-0.5)*3;
    const amplitude=0.65+draw('amplitude')*0.7;
    const baseline=0.92+draw('baseline')*0.16;
    const trend=0.65+draw('trend')*0.7;
    const noiseSeed=Math.floor(draw('noise')*0x100000000);
    const jitterHours=0.5+draw('jitter-hours')*2.5;
    const jitterAmplitude=0.04+draw('jitter-amplitude')*0.12;
    const dayShiftSeed=noiseSeed^0x23a9;
    const dayAmplitudeSeed=noiseSeed^0x3571;
    const fastSeed=noiseSeed^0x41b7;
    let cachedDay;
    let dayShift, dayAmplitude, dayStart1, dayEnd1, dayStart2, dayEnd2;
    let cachedKnot;
    let knotRand0, knotRand1;
    const wave={phase,amplitude,baseline,trend,jitterHours,
      // 可选 out/clock 供批量生成复用结果对象与逐采样时钟；单参数调用保持原返回新对象语义。
      at(time, out, clock) {
        let local, day, hour, fastSlot;
        if (clock) {
          local=clock.local;day=clock.day;hour=clock.hour;fastSlot=clock.fastSlot;
        } else {
          local=time/3600000+8;
          day=Math.floor(local/24);
          hour=((local%24)+24)%24;
          fastSlot=Math.floor(local*12);
        }
        if (day!==cachedDay) {
          const shift=phase+(randomAt(dayShiftSeed,day)-0.5)*0.8;
          dayShift=shift;
          dayAmplitude=amplitude*(0.9+randomAt(dayAmplitudeSeed,day)*0.2);
          dayStart1=7+shift;dayEnd1=11+shift;dayStart2=17+shift;dayEnd2=21+shift;
          cachedDay=day;
        }
        const envelope=ramp(hour,dayStart1,dayEnd1)*(1-ramp(hour,dayStart2,dayEnd2));
        const position=local/jitterHours,knot=Math.floor(position),t=smooth(position-knot);
        if (knot!==cachedKnot) {
          if (knot===cachedKnot+1) {
            knotRand0=knotRand1;
            knotRand1=randomAt(noiseSeed,knot+1);
          } else {
            knotRand0=randomAt(noiseSeed,knot);
            knotRand1=randomAt(noiseSeed,knot+1);
          }
          cachedKnot=knot;
        }
        const slow=(knotRand0*(1-t)+knotRand1*t)*2-1;
        const fast=randomAt(fastSeed,fastSlot)*2-1;
        const jitter=(slow*0.75+fast*0.25)*jitterAmplitude;
        const result=out??{};
        result.daily=(envelope*2-1)*dayAmplitude+jitter;
        result.load=clamp(0.16+envelope*0.66*dayAmplitude+jitter,0.03,0.98);
        result.jitter=jitter;
        return result;
      },
    };
    cache.set(key,wave);return wave;
  };
}
