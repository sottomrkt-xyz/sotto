(function(){
  var box=document.getElementById('attestBox'); if(!box) return;
  var KEY='sotto.wlc.skip';
  var ov=document.createElement('div'); ov.id='wlc'; ov.setAttribute('role','dialog'); ov.setAttribute('aria-modal','true'); ov.setAttribute('aria-labelledby','wlcT');
  ov.innerHTML='<div class="wlc-card"><div class="wlc-h">'+
    '<span class="wlc-mk"><svg viewBox="0 0 32 32" aria-hidden="true"><rect x="2.2" y="2.2" width="27.6" height="27.6" rx="8" fill="none" stroke="currentColor" stroke-width="2.4"/><rect x="13.5" y="13.5" width="10.5" height="10.5" rx="2.6" fill="currentColor"/></svg></span>'+
    '</div>'+
    '<h2 id="wlcT">Welcome to <em>Sotto</em></h2>'+
    '<p class="wlc-sub">Stock tokens are restricted products. Confirm each statement below to view markets.</p>'+
    '<div class="wlc-slot"></div>'+
    '<button type="button" class="wlc-skip">Just browse for now</button></div>';
  document.body.appendChild(ov);
  ov.querySelector('.wlc-slot').appendChild(box);
  var btn=document.getElementById('attestBtn'); if(btn) btn.textContent='Confirm and enter';
  // reopen button inside the page gate
  var gate=document.getElementById('gateBox'), re=document.createElement('button');
  re.type='button'; re.className='btn wlc-re'; re.textContent='Confirm eligibility'; re.hidden=true;
  if(gate) gate.appendChild(re);
  function open(){ov.classList.add('on');document.documentElement.classList.add('wlc-lock')}
  function close(){ov.classList.remove('on');document.documentElement.classList.remove('wlc-lock')}
  function sync(){
    var need=!box.hidden; re.hidden=!need;
    if(!need){close();return}
    var skip=false;try{skip=sessionStorage.getItem(KEY)==='1'}catch(e){}
    if(!skip) open();
  }
  new MutationObserver(sync).observe(box,{attributes:true,attributeFilter:['hidden']});
  ov.querySelector('.wlc-skip').addEventListener('click',function(){try{sessionStorage.setItem(KEY,'1')}catch(e){}close()});
  re.addEventListener('click',open);
  addEventListener('keydown',function(e){if(e.key==='Escape'&&ov.classList.contains('on')){try{sessionStorage.setItem(KEY,'1')}catch(_){}close()}});
  sync();
})();
