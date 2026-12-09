'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fuelPlan,formatRaceDuration,renderEstimate}=require('../calculations.js');
test('fuel: one full stint, no safety/formation fuel',()=>{const p=fuelPlan({burn:2,tank:100,baseLaps:20});assert.equal(p.totalFuel,40);assert.equal(p.recommendedStops,0);assert.equal(p.avgStint,40);});
test('fuel: adds safety laps and formation fuel',()=>{const p=fuelPlan({burn:2.1,tank:100,baseLaps:20,safetyLaps:1,formationFuel:.5});assert.equal(p.plannedLaps,21);assert.equal(p.totalFuel,44.6);});
test('fuel: tank capacity drives minimum stops',()=>{const p=fuelPlan({burn:3,tank:50,baseLaps:40});assert.equal(p.totalFuel,120);assert.equal(p.fuelStops,2);assert.equal(p.recommendedStops,2);});
test('fuel: mandatory stops are respected even if fuel does not require them',()=>{const p=fuelPlan({burn:1,tank:100,baseLaps:10,mandatoryStops:2});assert.equal(p.fuelStops,0);assert.equal(p.recommendedStops,2);assert.equal(p.stints,3);});
test('fuel: invalid inputs are rejected',()=>{assert.throws(()=>fuelPlan({burn:0,tank:100,baseLaps:10}));});
test('render: seconds × frames',()=>{assert.equal(renderEstimate({frameTime:45,unit:'sec',frames:250}).seconds,11250);});
test('render: minutes and hours convert correctly',()=>{assert.equal(renderEstimate({frameTime:2,unit:'min',frames:3}).seconds,360);assert.equal(renderEstimate({frameTime:1.5,unit:'hour',frames:2}).seconds,10800);});
test('render: rejects non-integer frame counts',()=>{assert.throws(()=>renderEstimate({frameTime:1,unit:'sec',frames:1.5}));});
test('fuel: fills the tank and pits only when the 1 L reserve threshold is reached',()=>{
  const p=fuelPlan({burn:3.65,tank:100,baseLaps:60});
  assert.equal(p.totalFuel,219);
  assert.equal(p.recommendedStops,2);
  assert.deepEqual(p.stintDetails.map(s=>s.laps),[27,27,6]);
  assert.deepEqual(p.stintDetails.map(s=>s.loadedFuel),[100,100,22.9]);
  assert.ok(Math.abs(p.stintDetails[0].fuelAtPit-1.45)<1e-9);
  assert.equal(p.lapDetails.length,60);
  assert.equal(p.lapDetails[0].remaining,96.35);
  assert.ok(Math.abs(p.lapDetails[26].remaining-1.45)<1e-9);
  assert.ok(Math.abs(p.lapDetails[59].remaining-1)<1e-9);
  assert.ok(p.stintDetails.every(s=>s.loadedFuel<=100));
});
test('fuel: formation lap fuel is included in first tank load',()=>{
  const p=fuelPlan({burn:3,tank:70,baseLaps:40,formationFuel:5});
  assert.equal(p.recommendedStops,1);
  assert.equal(p.stintDetails[0].loadedFuel,70);
});

test('race time: formats hours, minutes, seconds and milliseconds',()=>{assert.equal(formatRaceDuration(60*3*60+60*57+19.02),'3 sa 57 dk 19.020 sn');assert.equal(formatRaceDuration(92.45),'1 dk 32.450 sn');});
