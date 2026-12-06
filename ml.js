/* SVML: tiny local ML inference for the seismic viewer. No network, no CDN, no eval.
   Model format "svml1": JSON, weights as base64 little-endian float32.
   Layers: conv2d (same padding), relu, leaky, maxpool, upsample (nearest), conv2d 1x1..kxk final, sigmoid, tanh.
   Everything runs on typed arrays in this file; the page loads the weights file the USER picks locally. */
window.SVML=(function(){
'use strict';
function b64f32(s){const bin=atob(s);const n=bin.length/4;const u=new Uint8Array(n*4);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return new Float32Array(u.buffer)}
function parse(txt){
  const m=JSON.parse(txt);
  if(m.format!=='svml1')throw new Error('Not an svml1 model (format field missing or different)');
  if(!Array.isArray(m.layers)||!m.layers.length)throw new Error('Model has no layers');
  for(const L of m.layers){
    if(L.op==='conv2d'||L.op==='conv3d'){
      L.w=b64f32(L.w);L.b=b64f32(L.b);
      const need=(L.op==='conv2d'?L.cout*L.cin*L.kh*L.kw:L.cout*L.cin*L.kd*L.kh*L.kw);
      if(L.w.length!==need)throw new Error('conv weights length mismatch: got '+L.w.length+' expected '+need);
      if(L.b.length!==L.cout)throw new Error('conv bias length mismatch')}
  }
  return m}
/* tensor layout: channels-first Float32Array, shape [cin,h,w] */
function conv2d(x,cin,h,w,L){
  const {kh,kw,cout,w:W,b:B}=L,ph=(kh-1)/2|0,pw=(kw-1)/2|0;
  const out=new Float32Array(cout*h*w);
  for(let co=0;co<cout;co++){
    const wo=co*cin*kh*kw;
    for(let y=0;y<h;y++)for(let z=0;z<w;z++){
      let acc=B[co];
      for(let ci=0;ci<cin;ci++){
        const xo=ci*h*w,ko=wo+ci*kh*kw;
        for(let ky=0;ky<kh;ky++){const yy=y+ky-ph;if(yy<0||yy>=h)continue;
          for(let kz=0;kz<kw;kz++){const zz=z+kz-pw;if(zz<0||zz>=w)continue;
            acc+=x[xo+yy*w+zz]*W[ko+ky*kw+kz]}}}
      out[co*h*w+y*w+z]=acc}}
  return {data:out,cin:cout,h,w}}
function act(x,f){for(let i=0;i<x.length;i++)x[i]=f(x[i]);return x}
function maxpool(x,cin,h,w,k){
  const h2=h/k|0,w2=w/k|0,out=new Float32Array(cin*h2*w2);
  for(let c=0;c<cin;c++){const xo=c*h*w,oo=c*h2*w2;
    for(let y=0;y<h2;y++)for(let z=0;z<w2;z++){
      let m=-Infinity;for(let dy=0;dy<k;dy++)for(let dz=0;dz<k;dz++){const v=x[xo+(y*k+dy)*w+z*k+dz];if(v>m)m=v}
      out[oo+y*w2+z]=m}}
  return {data:out,cin,h:h2,w:w2}}
function upsample(x,cin,h,w,k){
  const h2=h*k,w2=w*k,out=new Float32Array(cin*h2*w2);
  for(let c=0;c<cin;c++){const xo=c*h*w,oo=c*h2*w2;
    for(let y=0;y<h2;y++)for(let z=0;z<w2;z++)out[oo+y*w2+z]=x[xo+(y/k|0)*w+(z/k|0)]}
  return {data:out,cin,h:h2,w:w2}}
/* run a 2D patch (h x w Float32Array, row-major) -> Float32Array h*w probabilities/scores */
function run2d(model,patch,h,w,cin0){
  let t={data:patch,cin:cin0||1,h,w};
  for(const L of model.layers){
    if(L.op==='conv2d'){const r=conv2d(t.data,t.cin,t.h,t.w,L);t={data:r.data,cin:r.cin,h:r.h,w:r.w}}
    else if(L.op==='relu')t.data=act(t.data,v=>v>0?v:0);
    else if(L.op==='leaky')t.data=act(t.data,v=>v>0?v:0.1*v);
    else if(L.op==='sigmoid')t.data=act(t.data,v=>1/(1+Math.exp(-v)));
    else if(L.op==='tanh')t.data=act(t.data,v=>Math.tanh(v));
    else if(L.op==='maxpool'){const r=maxpool(t.data,t.cin,t.h,t.w,L.k||2);t={data:r.data,cin:r.cin,h:r.h,w:r.w}}
    else if(L.op==='upsample'){const r=upsample(t.data,t.cin,t.h,t.w,L.k||2);t={data:r.data,cin:r.cin,h:r.h,w:r.w}}
    else throw new Error('unknown layer op '+L.op)}
  if(t.cin!==1)throw new Error('model must end with 1 channel, got '+t.cin);
  if(t.h!==h||t.w!==w)throw new Error('model changed the patch size ('+h+'x'+w+' -> '+t.h+'x'+t.w+'); use same-padding convs and matching pool/upsample');
  return t.data}
/* mismatch channel: best local misfit between neighbouring traces under shifts -4..4 (classical coherence) */
function mismatch4(sec,nx,ns){
  const out=new Float32Array(nx*ns);
  for(let x=0;x<nx-1;x++){
    const a=x*ns,b=(x+1)*ns;
    for(let y=0;y<ns;y++){
      let best=Infinity;
      for(let sh=-4;sh<=4;sh++){const yy=y+sh;if(yy<0||yy>=ns)continue;const d=sec[a+y]-sec[b+yy];const v=d*d;if(v<best)best=v}
      out[a+y]=best}}
  for(let y=0;y<ns;y++)out[(nx-1)*ns+y]=out[(nx-2)*ns+y];
  return out}
/* sliding-window inference over a section: cb(frac) for progress, may throw 'cancel' */
async function runSection(model,sec,nx,ns,cb,tok){
  if(model.norm==='rms'){let m=0;for(let i=0;i<sec.length;i++)m+=sec[i];m/=sec.length;
    let v=0;for(let i=0;i<sec.length;i++){const d=sec[i]-m;v+=d*d}v=Math.sqrt(v/sec.length)||1;
    const cp=new Float32Array(sec.length);for(let i=0;i<sec.length;i++)cp[i]=(sec[i]-m)/v;sec=cp}
  const ph=model.patch?model.patch[0]:65,pw=model.patch?model.patch[1]:65;
  const out=new Float32Array(nx*ns);const cnt=new Float32Array(nx*ns);
  const sy=Math.max(1,(ph/2)|0),sx=Math.max(1,(pw/2)|0);
  let done=0;const total=Math.ceil(ns/sy)*Math.ceil(nx/sx);
  const two=model.input==='amp+mismatch4';
  const sec2=two?mismatch4(sec,nx,ns):null;
  const patch=new Float32Array((two?2:1)*ph*pw);
  for(let y0=0;y0<ns;y0+=sy)for(let x0=0;x0<nx;x0+=sx){
    if(tok&&tok.cancel)throw new Error('cancel');
    for(let y=0;y<ph;y++)for(let x=0;x<pw;x++){
      const yy=Math.min(ns-1,Math.max(0,y0+y-(ph/2|0))),xx=Math.min(nx-1,Math.max(0,x0+x-(pw/2|0)));
      patch[y*pw+x]=sec[xx*ns+yy];
      if(two)patch[ph*pw+y*pw+x]=sec2[xx*ns+yy]}
    const r=run2d(model,patch,ph,pw,two?2:1);
    for(let y=0;y<ph;y++)for(let x=0;x<pw;x++){
      const yy=y0+y-(ph/2|0),xx=x0+x-(pw/2|0);if(yy<0||yy>=ns||xx<0||xx>=nx)continue;
      out[xx*ns+yy]+=r[y*pw+x];cnt[xx*ns+yy]++}
    done++;if(done%24===0){if(cb)cb(done/total);await new Promise(r=>setTimeout(r,0))}}
  for(let i=0;i<out.length;i++)out[i]/=cnt[i]||1;
  if(cb)cb(1);
  return out}
return {parse,run2d,runSection,mismatch4,b64f32}})();
