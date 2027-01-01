// Ratio living help panel. Local only: loads help/help.json from the same origin. No libraries.
// Copyright (c) 2026 Gal Hartman. All rights reserved.
(function(){
  var data=null,panel;
  var aboutStory={"title": "Why Zeuglodon Interpreter?", "items": [["The evolutionary leap.", "One of the most striking turns in mammalian evolution was the return to the sea. Over millions of years, the land-dwelling ancestors of whales gave rise to animals that could spend their entire lives in the ocean. Zeuglodon, now known scientifically as Basilosaurus, represents that shift. By the late Eocene it was fully marine, yet it still had tiny hind limbs, a trace of its life on land through its ancestors."], ["The origin of the name.", "In 1839, Richard Owen proposed the name Zeuglodon, from Greek roots meaning \"yoked tooth.\" In cross-section, the lobes of one of its teeth looked as though they were joined by a yoke. Owen recognized the fossils as those of an ancient whale, rather than the marine reptile they had first been taken for. The earlier name, Basilosaurus, remains the accepted scientific name."], ["The next stage in seismic interpretation.", "The name expresses the ambition behind Zeuglodon Interpreter: a shift from using software mainly to map what we see in the seismic data to using AI to help test what those observations could mean. The goal is to bring AI into the work of maturing a prospect: comparing geological interpretations, making uncertainty visible, and deciding what evidence would most improve the next decision. The geoscientist still makes the call. The change is in what they can test before making it."]]};
  function esc(s){return String(s).replace(/[&<>]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;'}[c];});}
  function md(b){return esc(b).replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>').replace(/\n/g,'<br>');}
  function bundled(path){return typeof offlineAsset==='function'?offlineAsset(path):null;}
  function load(cb){if(data)return cb();var inline=bundled('help/help.json');
    (inline!=null?Promise.resolve().then(function(){return JSON.parse(inline);}):fetch('help/help.json').then(function(r){return r.json();})).then(function(j){data=j;cb();})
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
        d.innerHTML='<form method="dialog" class="rh-about-top"><h2 id="rh-about-title">About Zeuglodon Interpreter</h2><button aria-label="Close About">&times;</button></form><div class="rh-about-layout" tabindex="0" role="region" aria-label="Illustration and name story"><figure><img alt="A prehistoric whale rising toward a stormy sea surface above folded sedimentary layers."><figcaption>Zeuglodon rising through an ancient sea</figcaption></figure><article class="rh-about-story" aria-labelledby="rh-about-story-title"><h3 id="rh-about-story-title">'+esc(aboutStory.title)+'</h3><ol>'+aboutStory.items.map(function(section){return '<li><h4>'+esc(section[0])+'</h4><p>'+esc(section[1])+'</p></li>';}).join('')+'</ol></article></div>';
        d.querySelector('img').src=bundled('branding/zeuglodon-illustration.jpg')||'branding/zeuglodon-illustration.jpg';
        d.addEventListener('close',function(){aboutLink.focus();});
        document.body.appendChild(d);}
      d.showModal();d.querySelector('.rh-about-layout').scrollTop=0;};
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
