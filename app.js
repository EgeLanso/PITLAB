(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const ids = ['burn','tank','laps','minutes','lapMinutes','lapSeconds','lapMilliseconds','pitCount','safe','formationFuel','frameTime','frameCount'];
  const read = (id) => {
    const raw = String($(id).value ?? '').trim();
    if (raw === '') return null;
    // Accept both Turkish decimal comma and standard decimal point.
    const normalized = raw.replace(',', '.');
    const value = Number(normalized);
    return Number.isFinite(value) ? value : NaN;
  };
  const validPositive = (v) => v !== null && Number.isFinite(v) && v > 0;
  const validNonNegative = (v) => v !== null && Number.isFinite(v) && v >= 0;
  const fmt = (n, digits=2) => new Intl.NumberFormat('tr-TR',{minimumFractionDigits:digits,maximumFractionDigits:digits}).format(n);
  let fuelState = null;
  let renderState = null;

  function navigate(view) {
    document.querySelectorAll('.view').forEach(section => section.classList.toggle('active', section.id === view));
    window.scrollTo({top:0,behavior:'smooth'});
    if (view === 'assistant') updateApiStatus();
    if (view === 'fuel') calculateFuel();
    if (view === 'render') calculateRender();
  }
  document.querySelectorAll('[data-view]').forEach(el => el.addEventListener('click', () => navigate(el.dataset.view)));
  $('mode').addEventListener('change', () => {
    const timeMode = $('mode').value === 'time';
    $('minutesWrap').classList.toggle('hidden', !timeMode);
    $('raceLapsWrap').classList.toggle('hidden', timeMode);
    calculateFuel();
  });
  $('formation').addEventListener('change', () => {
    $('formationWrap').classList.toggle('hidden', !$('formation').checked);
    calculateFuel();
  });
  ['burn','tank','laps','minutes','lapMinutes','lapSeconds','lapMilliseconds','pitCount','safe','safelap','formationFuel'].forEach(id => $(id).addEventListener('input', calculateFuel));
  ['frameTime','timeUnit','frameCount'].forEach(id => $(id).addEventListener('input', calculateRender));

  function setFuelError(message) {
    $('fuelTotal').innerHTML = '— <span class="unit">L gerekli</span>';
    ['totalLaps','stopsOut','range','stint','raceTimeOut'].forEach(id => $(id).textContent = '—');
    $('fuelAdvice').textContent = message;
    $('fuelAdvice').classList.add('error');
    $('stintPanel').hidden = true;
    $('stintSummary').innerHTML = ''; $('lapFuelRows').innerHTML = '';
    fuelState = null;
  }
  function calculateFuel() {
    const burn=read('burn'), tank=read('tank'), pitRaw=read('pitCount'), safeRaw=read('safe');
    const mode=$('mode').value;
    const duration=mode==='time'?read('minutes'):null;
    const lapMinuteRaw=read('lapMinutes'), lapSecondRaw=read('lapSeconds'), lapMsRaw=read('lapMilliseconds');
    const lapTimeTouched=[lapMinuteRaw,lapSecondRaw,lapMsRaw].some(v=>v!==null);
    const lapTimePartsValid=[lapMinuteRaw,lapSecondRaw,lapMsRaw].every(v=>v===null || (Number.isFinite(v)&&v>=0)) &&
      (lapSecondRaw===null || (Number.isInteger(lapSecondRaw)&&lapSecondRaw<60)) && (lapMsRaw===null || (Number.isInteger(lapMsRaw)&&lapMsRaw<=999));
    const lapTime=lapTimeTouched&&lapTimePartsValid?((lapMinuteRaw||0)*60+(lapSecondRaw||0)+(lapMsRaw||0)/1000):null;
    const baseLaps=mode==='laps'?read('laps'):(validPositive(duration)&&validPositive(lapTime)?Math.ceil(duration*60/lapTime):null);
    const safetyEnabled=$('safelap').checked;
    const safetyLaps=safetyEnabled?(safeRaw===null?0:safeRaw):0;
    const formationEnabled=$('formation').checked;
    const formationFuel=formationEnabled?read('formationFuel'):0;
    if (burn===null || tank===null || (mode==='laps' && baseLaps===null) || (mode==='time' && (!validPositive(duration)||!validPositive(lapTime)||!lapTimePartsValid))) {
      setFuelError(mode==='time'?'Yakıt tüketimi, depo, yarış süresi ve geçerli tur süresini (dk/sn/ms) gir.':'Yakıt tüketimi, depo ve yarış tur sayısını gir.'); return;
    }
    const mandatoryStops = pitRaw === null ? 0 : pitRaw;
    const enteredSafetyLaps = safeRaw === null ? 0 : safeRaw;
    if (!validPositive(burn) || !validPositive(tank) ||
        !Number.isInteger(baseLaps) || baseLaps < 1 ||
        !Number.isInteger(mandatoryStops) || mandatoryStops < 0 ||
        !Number.isInteger(enteredSafetyLaps) || enteredSafetyLaps < 0 ||
        (formationEnabled && !validNonNegative(formationFuel))) {
      setFuelError('Değerleri kontrol et: tüketim/depo pozitif; tur ve pit sayıları tam sayı olmalı.'); return;
    }
    let plan;
    try { plan=window.PitlabMath.fuelPlan({burn,tank,baseLaps,mandatoryStops,safetyLaps,formationFuel:formationEnabled?formationFuel:0}); }
    catch (_) {setFuelError('Girilen değerler hesaplanamayacak kadar büyük veya geçersiz.');return;}
    const {plannedLaps,totalFuel,recommendedStops,avgStint,maxRange,stintDetails,lapDetails}=plan;
    if (!Number.isFinite(totalFuel) || totalFuel<=0 || totalFuel>1e9) {setFuelError('Girilen değerler hesaplanamayacak kadar büyük.');return;}
    const maxStintLoad=Math.max(...stintDetails.map(s=>s.loadedFuel));
    const raceTimeSeconds=validPositive(lapTime)?plannedLaps*lapTime:null;
    const raceTimeText=raceTimeSeconds===null?'—':window.PitlabMath.formatRaceDuration(raceTimeSeconds);
    let advice=`Yarış boyunca toplam ${fmt(totalFuel)} L yakıt tüketilecek. ${tank} L depo sınırına göre ${recommendedStops} pit-stop ve ${stintDetails.length} stint gerekiyor.`;
    if (mandatoryStops>plan.fuelStops) advice+=` Girdiğin ${mandatoryStops} zorunlu pit-stop da plana dahil edildi.`;
    if (recommendedStops===0) advice+=' Tek depo yeterli görünüyor.';
    else advice+=` Depo her yakıt stintinin başında mümkün olduğunca ${fmt(tank)} L doldurulacak. Araç, depoda ${fmt(plan.reserve,1)} L rezerv kalacak sınıra kadar devam edecek; son stintte yalnızca finişe ${fmt(plan.reserve,1)} L rezervle ulaşacak kadar yakıt alınacak.`;
    if (mode==='time') advice+=` Zaman yarışı ${baseLaps} tur olarak tahmin edildi (yarış süresi / ortalama tur süresi yukarı yuvarlandı).`;
    if (raceTimeSeconds!==null) advice+=` Girilen ortalama tur süresine göre tahmini toplam sürüş süresi: ${raceTimeText}.`;
    else advice+=' Toplam yarış ve stint sürelerini görmek için ortalama tur süresini dk/sn/ms olarak gir.';
    if (formationEnabled) advice+=` Formation lap için ${fmt(formationFuel)} L ilk stint yüküne eklendi.`;
    advice+=' Hesap teoriktir; gerçek tüketim ve güvenlik payı için ek yakıt bırak.';
    $('fuelTotal').innerHTML=`${fmt(totalFuel)} <span class="unit">L toplam yarış yakıtı</span>`;
    $('totalLaps').textContent=plannedLaps.toLocaleString('tr-TR')+(formationEnabled?' + formation':'');
    $('stopsOut').textContent=recommendedStops.toLocaleString('tr-TR');
    $('range').textContent=`${fmt(maxRange,1)} tur`;
    $('stint').textContent=`${fmt(maxStintLoad,1)} L`;
    $('raceTimeOut').textContent=raceTimeText;
    $('fuelAdvice').textContent=advice;$('fuelAdvice').classList.remove('error');
    $('stintSummary').innerHTML=stintDetails.map(st=>`<div class="stint-card"><strong>Stint ${st.number}</strong><span>Tur ${st.startLap}–${st.endLap}</span><span>${st.laps} tur</span>${validPositive(lapTime)?`<span>Stint süresi: ${window.PitlabMath.formatRaceDuration(st.laps*lapTime)}</span>`:''}<b>${fmt(st.loadedFuel)} L yüklenecek</b>${st.number<stintDetails.length?`<small>Pit girişinde teorik kalan: ${fmt(st.fuelAtPit)} L · sonraki stintte depo ${fmt(tank)} L'ye tamamlanır</small>`:`<small>Yarış bitişinde teorik rezerv: ${fmt(st.finishReserve,1)} L</small>`}</div>`).join('');
    $('lapFuelRows').innerHTML=lapDetails.map(row=>`<tr><td>${row.lap}</td><td>${row.stint}</td><td>${fmt(row.remaining)} L</td></tr>`).join('');
    $('stintPanel').hidden=false;
    fuelState={mode,baseLaps,plannedLaps,burn,tank,mandatoryStops,recommendedStops,safetyLaps,formationEnabled,formationFuel,totalFuel,avgStint,maxStintLoad,stintDetails,lapDetails,lapTime,raceTimeSeconds};
  }

  function resetFuel() {
    ['burn','tank','laps','minutes','lapMinutes','lapSeconds','lapMilliseconds','pitCount','safe','formationFuel'].forEach(id=>$(id).value='');
    $('mode').value='laps';$('safelap').checked=false;$('formation').checked=false;
    $('minutesWrap').classList.add('hidden');$('raceLapsWrap').classList.remove('hidden');$('formationWrap').classList.add('hidden');calculateFuel();
  }
  function copy(text) {
    if (!text) return;
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(()=>alert('Sonuç kopyalandı.')).catch(()=>fallbackCopy(text));
    else fallbackCopy(text);
  }
  function fallbackCopy(text) {const area=document.createElement('textarea');area.value=text;area.style.position='fixed';area.style.opacity='0';document.body.appendChild(area);area.select();try{document.execCommand('copy');alert('Sonuç kopyalandı.');}catch(_){alert('Kopyalama desteklenmiyor.');}area.remove();}
  $('resetFuel').addEventListener('click',resetFuel);
  $('copyFuel').addEventListener('click',()=>copy(fuelState?`PITLAB yakıt planı\nToplam yakıt: ${fmt(fuelState.totalFuel)} L\nTur: ${fuelState.plannedLaps}\nTahmini yarış süresi: ${fuelState.raceTimeSeconds===null?'Girilen değil':window.PitlabMath.formatRaceDuration(fuelState.raceTimeSeconds)}\nPit-stop: ${fuelState.recommendedStops}\nDepo: ${fmt(fuelState.tank)} L\n\n${fuelState.stintDetails.map(s=>`Stint ${s.number}: Tur ${s.startLap}-${s.endLap}, ${fmt(s.loadedFuel)} L yüklenecek${validPositive(fuelState.lapTime)?`, süre ${window.PitlabMath.formatRaceDuration(s.laps*fuelState.lapTime)}`:''}`).join('\n')}\n\nTur sonu kalan yakıt:\n${fuelState.lapDetails.map(r=>`Tur ${r.lap} (Stint ${r.stint}): ${fmt(r.remaining)} L`).join('\n')}`:''));

  function duration(seconds) {
    let s=Math.round(seconds);const h=Math.floor(s/3600);s%=3600;const m=Math.floor(s/60);s%=60;
    const parts=[];if(h)parts.push(`${h} sa`);if(m)parts.push(`${m} dk`);if(s||parts.length===0)parts.push(`${s} sn`);return parts.join(' ');
  }
  function calculateRender() {
    const frameTime=read('frameTime'),frames=read('frameCount');
    if(frameTime===null||frames===null){$('renderTotal').textContent='—';$('renderFrames').textContent='—';$('renderSeconds').textContent='—';$('renderAdvice').textContent='Kare başına süreyi ve toplam kare sayısını gir.';renderState=null;return;}
    if(!validPositive(frameTime)||!Number.isInteger(frames)||frames<1){$('renderTotal').textContent='—';$('renderFrames').textContent='—';$('renderSeconds').textContent='—';$('renderAdvice').textContent='Süre pozitif, kare sayısı pozitif bir tam sayı olmalı.';renderState=null;return;}
    let estimate;try{estimate=window.PitlabMath.renderEstimate({frameTime,frames,unit:$('timeUnit').value});}catch(_){$('renderAdvice').textContent='Girilen değerler çok büyük veya geçersiz.';renderState=null;return;}
    const multiplier=$('timeUnit').value==='min'?60:$('timeUnit').value==='hour'?3600:1;
    const seconds=estimate.seconds;
    $('renderTotal').textContent=duration(seconds);$('renderFrames').textContent=frames.toLocaleString('tr-TR');$('renderSeconds').textContent=Math.round(seconds).toLocaleString('tr-TR')+' sn';
    $('renderAdvice').textContent=`${duration(frameTime*multiplier)} / kare × ${frames.toLocaleString('tr-TR')} kare = ${duration(seconds)}.`;
    renderState={frameTime,frames,unit:$('timeUnit').value,seconds};
  }
  function resetRender(){['frameTime','frameCount'].forEach(id=>$(id).value='');$('timeUnit').value='sec';calculateRender();}
  $('resetRender').addEventListener('click',resetRender);
  $('copyRender').addEventListener('click',()=>copy(renderState?`PITLAB Blender render tahmini\n${renderState.frameTime} ${renderState.unit} / kare × ${renderState.frames} kare\nToplam: ${duration(renderState.seconds)} (${Math.round(renderState.seconds)} sn)`:''));

  function apiBase(){return String(window.PITLAB_CONFIG?.API_BASE_URL||'').trim().replace(/\/$/,'');}
  function updateApiStatus(){const ready=Boolean(apiBase());$('apiStatus').textContent=ready?'Backend yapılandırıldı':'API ayarı gerekli';$('apiStatus').style.color=ready?'var(--lime)':'var(--orange)';}
  $('askFuelAI').addEventListener('click',()=>{if(!fuelState){alert('Önce yakıt hesaplaması için gerekli alanları doldur.');return;}navigate('assistant');});
  $('backToFuel').addEventListener('click',()=>navigate('fuel'));
  $('runAI').addEventListener('click',async()=>{
    const output=$('aiOutput');
    const base=apiBase();
    if(!base){output.textContent='Groq bağlantısı henüz yapılandırılmadı. config.js içindeki API_BASE_URL alanını Render backend adresinle doldur. API anahtarını buraya veya frontend dosyalarına ekleme.';return;}
    if(!fuelState){output.textContent='Önce yakıt hesaplayıcısında geçerli bir plan oluştur.';return;}

    const button=$('runAI');
    button.disabled=true;
    button.textContent='Analiz ediliyor…';
    output.setAttribute('aria-busy','true');
    output.textContent='Groq yanıt hazırlıyor. Uzun yanıtlar otomatik olarak tamamlanır…';

    try{
      const response=await fetch(`${base}/api/strategy`,{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({fuel:fuelState,question:$('aiQuestion').value.trim()})
      });
      const payload=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(payload.error||`Backend hatası (${response.status})`);

      const answer=typeof payload.answer==='string'&&payload.answer.trim()
        ?payload.answer.trim()
        :'Backend boş yanıt döndürdü.';
      output.textContent=answer;
      if(payload.truncated===true){
        output.textContent+='\n\nNot: Groq yanıtı sağlayıcı sınırına ulaştı. Görünen metin alınabilen en uzun tamamlanmış yanıttır; daha kısa bir soru ile tekrar deneyebilirsin.';
      }
      output.scrollIntoView({behavior:'smooth',block:'nearest'});
    }catch(error){
      output.textContent=`Bağlantı/analiz hatası: ${error.message}\nBackend adresini, CORS ayarını ve Render sunucu loglarını kontrol et.`;
    }finally{
      output.removeAttribute('aria-busy');
      button.disabled=false;
      button.textContent='Stratejiyi analiz et';
    }
  });
  updateApiStatus();calculateFuel();calculateRender();
})();
