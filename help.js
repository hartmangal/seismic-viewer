// Ratio living help panel. Local only: loads help/help.json from the same origin. No libraries.
// Copyright (c) 2026 Gal Hartman. All rights reserved.
(function(){
  var data=null,panel;
  function esc(s){return String(s).replace(/[&<>]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;'}[c];});}
  function md(b){return esc(b).replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>').replace(/\n/g,'<br>');}
  function load(cb){if(data)return cb();fetch('help/help.json').then(function(r){return r.json();}).then(function(j){data=j;cb();})
    .catch(function(){panel.querySelector('.rh-body').textContent='Help file could not be loaded.';});}
  function show(id){var t=data.topics.filter(function(x){return x.id===id;})[0];if(!t)return;
    panel.querySelector('.rh-body').innerHTML='<a href="#" data-back>&larr; back</a><h3>'+esc(t.title)+'</h3><p>'+md(t.body)+'</p>'+(t.status?'<small>'+esc(t.status)+'</small>':'');}
  function list(q){var ws=q.toLowerCase().split(/\s+/).filter(Boolean);
    var r=data.topics.map(function(t){var s=(t.title+' '+(t.keywords||[]).join(' ')+' '+t.body).toLowerCase();
      return [t,ws.length?ws.filter(function(w){return s.indexOf(w)>=0;}).length:(t.type==='workflow'?1:0)];})
      .filter(function(x){return x[1]>0;}).sort(function(a,b){return (b[1]-a[1])||((b[0].type==='workflow')-(a[0].type==='workflow'));}).slice(0,30);
    panel.querySelector('.rh-body').innerHTML=r.map(function(x){return '<div><a href="#" data-id="'+esc(x[0].id)+'">'+esc(x[0].title)+'</a> <small>'+esc(x[0].type)+'</small></div>';}).join('')||'No match.';}
  function open(id){if(!panel){panel=document.createElement('div');panel.className='rh-panel';
    panel.innerHTML='<div class="rh-head"><input class="rh-q" placeholder="Search help" aria-label="Search help"><button class="rh-x" aria-label="Close help">&times;</button></div><div class="rh-body"></div><div class="rh-foot"></div>';
    document.body.appendChild(panel);
    var aboutLink=document.createElement('button');aboutLink.type='button';aboutLink.className='rh-about';aboutLink.textContent='About';aboutLink.title='About Zeuglodon Interpreter';
    panel.querySelector('.rh-head').insertBefore(aboutLink,panel.querySelector('.rh-x'));
    aboutLink.onclick=function(){
      var d=document.querySelector('.rh-about-dialog');
      if(!d){d=document.createElement('dialog');d.className='rh-about-dialog';d.setAttribute('aria-labelledby','rh-about-title');
        d.innerHTML='<form method="dialog" class="rh-about-top"><h2 id="rh-about-title">About Zeuglodon Interpreter</h2><button aria-label="Close About">&times;</button></form><figure><img src="branding/zeuglodon-illustration.jpg" alt="A prehistoric whale rising toward a stormy sea surface above folded sedimentary layers."><figcaption>Zeuglodon rising through an ancient sea</figcaption></figure>';
        document.body.appendChild(d);}
      d.showModal();};
    panel.querySelector('.rh-x').onclick=function(){panel.style.display='none';};
    panel.querySelector('.rh-q').oninput=function(e){list(e.target.value);};
    panel.addEventListener('click',function(e){var a=e.target.closest('a');if(!a)return;e.preventDefault();
      if(a.hasAttribute('data-back'))list(panel.querySelector('.rh-q').value);else show(a.getAttribute('data-id'));});}
    panel.style.display='block';
    load(function(){panel.querySelector('.rh-foot').textContent=data.app+' | app '+data.appVersion+' | help built '+data.built+' | '+data.copyright;
      id?show(id):list('');});}
  function init(){var b=document.createElement('button');b.className='rh-btn';b.textContent='Help';b.title='Open help (?)';b.onclick=function(){open();};document.body.appendChild(b);
    document.addEventListener('keydown',function(e){if(e.key==='?'&&!/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))open();});}
  window.RatioHelp={open:open};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
