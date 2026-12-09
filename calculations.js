(function(root){
  'use strict';
  function fuelPlan(input){
    const {burn,tank,baseLaps,mandatoryStops=0,safetyLaps=0,formationFuel=0}=input;
    const reserve=1;
    if(!Number.isFinite(burn)||burn<=0||!Number.isFinite(tank)||tank<=reserve||!Number.isInteger(baseLaps)||baseLaps<1||!Number.isInteger(mandatoryStops)||mandatoryStops<0||!Number.isInteger(safetyLaps)||safetyLaps<0||!Number.isFinite(formationFuel)||formationFuel<0)throw new Error('Invalid fuel inputs');
    const plannedLaps=baseLaps+safetyLaps;
    const totalFuel=plannedLaps*burn+formationFuel;
    const firstRange=Math.floor((tank-reserve-formationFuel+1e-9)/burn);
    const normalRange=Math.floor((tank-reserve+1e-9)/burn);
    if(firstRange<1||normalRange<1)throw new Error('Tank capacity cannot complete even one lap while keeping the reserve');
    let fuelStops=0, remainingLaps=plannedLaps, first=true;
    while(remainingLaps>(first?firstRange:normalRange)){
      fuelStops++; remainingLaps-=first?firstRange:normalRange; first=false;
      if(fuelStops>plannedLaps)throw new Error('Unable to build fuel plan');
    }
    const stops=Math.max(mandatoryStops,fuelStops);
    const stintCount=stops+1;
    const stintLaps=[];
    if(stops===fuelStops){
      let left=plannedLaps;
      for(let i=0;i<stintCount;i++){
        const cap=i===0?firstRange:normalRange;
        const laps=Math.min(cap,left);stintLaps.push(laps);left-=laps;
      }
      if(left>0)throw new Error('Unable to fit race into tank capacity');
    }else{
      const base=Math.floor(plannedLaps/stintCount),extra=plannedLaps%stintCount;
      for(let i=0;i<stintCount;i++)stintLaps.push(base+(i<extra?1:0));
      if(stintLaps.some((laps,i)=>laps>(i===0?firstRange:normalRange)))throw new Error('Mandatory stops cannot fit the tank capacity');
    }
    const stintDetails=[];let lap=1;
    for(let i=0;i<stintLaps.length;i++){
      const laps=stintLaps[i],isFirst=i===0,isLast=i===stintLaps.length-1;
      const raceFuel=laps*burn,formation=isFirst?formationFuel:0;
      const loadedFuel=isLast?raceFuel+formation+reserve:tank;
      const fuelAtPit=loadedFuel-raceFuel-formation;
      stintDetails.push({number:i+1,startLap:lap,endLap:lap+laps-1,laps,loadedFuel,raceFuel,formationFuel:formation,fuelAtPit,finishReserve:isLast?reserve:0});
      lap+=laps;
    }
    const lapDetails=[];
    for(const stint of stintDetails){
      let remaining=stint.loadedFuel-stint.formationFuel;
      for(let n=0;n<stint.laps;n++){
        remaining=Math.max(0,remaining-burn);
        if(Math.abs(remaining)<1e-9)remaining=0;
        lapDetails.push({lap:stint.startLap+n,stint:stint.number,remaining});
      }
    }
    const maxRange=tank/burn;
    return {plannedLaps,totalFuel,fuelStops,recommendedStops:stintDetails.length-1,stints:stintDetails.length,avgStint:totalFuel/stintDetails.length,maxRange,usableRange:normalRange,reserve,stintDetails,lapDetails};
  }
  function formatRaceDuration(seconds){
    if(!Number.isFinite(seconds)||seconds<0)throw new Error('Invalid race duration');
    let totalMs=Math.round(seconds*1000);
    const hours=Math.floor(totalMs/3600000); totalMs%=3600000;
    const minutes=Math.floor(totalMs/60000); totalMs%=60000;
    const wholeSeconds=Math.floor(totalMs/1000);
    const milliseconds=totalMs%1000;
    const secondText=String(wholeSeconds).padStart(2,'0')+'.'+String(milliseconds).padStart(3,'0');
    return hours>0?`${hours} sa ${String(minutes).padStart(2,'0')} dk ${secondText} sn`:`${minutes} dk ${secondText} sn`;
  }
  function renderEstimate(input){
    const {frameTime,unit='sec',frames}=input;
    if(!Number.isFinite(frameTime)||frameTime<=0||!Number.isInteger(frames)||frames<1||!['sec','min','hour'].includes(unit))throw new Error('Invalid render inputs');
    const factor=unit==='min'?60:unit==='hour'?3600:1;
    const seconds=frameTime*factor*frames;
    if(!Number.isFinite(seconds)||seconds>1e12)throw new Error('Render estimate is too large');
    return {seconds};
  }
  const api={fuelPlan,formatRaceDuration,renderEstimate};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.PitlabMath=api;
})(typeof window!=='undefined'?window:globalThis);
