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

/* ===== learned horizon tracker (task 'horizon-track'): fixed conv bank + trainable softmax readout ===== */
function rmsNorm(sec){let m=0;for(let i=0;i<sec.length;i++)m+=sec[i];m/=sec.length;let v=0;for(let i=0;i<sec.length;i++){const d=sec[i]-m;v+=d*d}v=Math.sqrt(v/sec.length)||1;
  const o=new Float32Array(sec.length);for(let i=0;i<sec.length;i++)o[i]=(sec[i]-m)/v;return o}
function trkPrep(model){
  if(model.task!=='horizon-track')throw new Error('not a tracker model');
  const T=model._trk||(model._trk={});
  if(!T.bank){const ks=model.bankShape;T.nb=ks[0];T.ks=ks[2];T.bank=b64f32(model.bank);
    const L=model.layers[0];T.W=new Float32Array(b64f32(L.w));T.b=new Float32Array(b64f32(L.b));T.W0=T.W0||new Float32Array(T.W);T.no=model.offsets.length}
  return T}
function trkFeat(T,model,nd,nx,ns,x,t,flip){
  const ph=model.patch[0],pw=model.patch[1],KS=T.ks,nb=T.nb;
  const r0=Math.max(0,Math.min(ns-ph,Math.round(t)-(ph>>1))),c0=Math.max(0,Math.min(nx-pw,x-(pw>>1)));
  const f=new Float32Array(nb),np_=(ph-KS+1)*(pw-KS+1);
  for(let k=0;k<nb;k++){let acc=0;const bo=k*KS*KS;
    for(let i=0;i<=ph-KS;i++)for(let j=0;j<=pw-KS;j++){let c=0;
      for(let a=0;a<KS;a++)for(let b=0;b<KS;b++){const col=flip?(pw-1-(j+b)):(j+b);c+=nd[(c0+col)*ns+r0+i+a]*T.bank[bo+a*KS+b]}
      acc+=c}
    const v=acc/np_;f[k]=v>0?v:0}
  return f}
function trkProbs(T,f){const no=T.no,nb=T.nb,z=new Float32Array(no);
  for(let o=0;o<no;o++){let s=T.b[o];for(let i=0;i<nb;i++)s+=f[i]*T.W[i*no+o];z[o]=s}
  let mx=-1e9;for(let o=0;o<no;o++)if(z[o]>mx)mx=z[o];let sum=0;for(let o=0;o<no;o++){z[o]=Math.exp(z[o]-mx);sum+=z[o]}
  for(let o=0;o<no;o++)z[o]/=sum;return z}
/* seed (x0,t0 in samples). returns {t:Float32Array(nx) NaN where not tracked, conf:Float32Array, stop:{left,right}} ; stops where confidence < tau */
function trackLearned(model,data,nx,ns,x0,t0,tau,priorW){const opt_w=priorW==null?0.3:priorW;
  const T=trkPrep(model),nd=rmsNorm(data),t=new Float32Array(nx).fill(NaN),cf=new Float32Array(nx).fill(NaN),stop={};
  t[x0]=t0;cf[x0]=1;
  for(const dir of [1,-1]){let prev=t0,x=x0;stop[dir>0?'right':'left']=null;
    while(x+dir>=0&&x+dir<nx){
      const p=trkProbs(T,trkFeat(T,model,nd,nx,ns,x,prev,dir<0));
      /* learned prior x waveform correlation between this trace and the next (window +-6 samples) */
      let bi=-1,bs=-1e9,bc=0;const cc=new Float32Array(T.no).fill(-2),pr=Math.round(prev);
      for(let o=0;o<T.no;o++){const u=pr+model.offsets[o];if(u<7||u>ns-8)continue;
        let ab=0,aa=0,bb=0;for(let k=-6;k<=6;k++){const a=nd[x*ns+pr+k],b=nd[(x+dir)*ns+u+k];ab+=a*b;aa+=a*a;bb+=b*b}
        const c=ab/(Math.sqrt(aa*bb)||1);cc[o]=c;const sc=Math.log(p[o]+1e-6)*(opt_w)+c*6;if(sc>bs){bs=sc;bi=o;bc=c}}
      if(bi<0||bc<tau){stop[dir>0?'right':'left']=x+dir;break}
      /* sub-sample refinement (parabola through the 3 correlations around the winner), carried as a float so slow dips accumulate */
      let fr=0;if(bi>0&&bi<T.no-1&&cc[bi-1]>-2&&cc[bi+1]>-2){const den=cc[bi-1]-2*cc[bi]+cc[bi+1];if(den<0)fr=Math.max(-0.5,Math.min(0.5,0.5*(cc[bi-1]-cc[bi+1])/den))}
      prev=Math.max(8,Math.min(ns-9,prev+model.offsets[bi]+fr));x+=dir;t[x]=prev;cf[x]=bc}}
  return {t,conf:cf,stop}}
/* learn from picks: picks = Float32Array(nx) of pick time (samples), NaN where none. adjacent traces only. Anchored to the loaded weights (anti-forgetting). */
function fitTracker(model,data,nx,ns,picks,opt){
  opt=opt||{};const T=trkPrep(model),nd=rmsNorm(data),X=[],Y=[];
  for(let x=0;x+1<nx;x++){const a=picks[x],b=picks[x+1];if(isNaN(a)||isNaN(b))continue;
    const d=Math.round(b-a),oi=model.offsets.indexOf(d);if(oi<0)continue;
    X.push(trkFeat(T,model,nd,nx,ns,x,a,false));Y.push(oi);
    const m=trkFeat(T,model,nd,nx,ns,x+1,b,true);X.push(m);Y.push(model.offsets.indexOf(-d))}
  const keep=[];for(let i=0;i<X.length;i++)if(Y[i]>=0)keep.push(i);
  if(keep.length<8)throw new Error('need at least 8 adjacent-trace pick pairs on this section (found '+(keep.length/2|0)+')');
  const lr=opt.lr||0.05,ep=opt.epochs||60,lam=opt.anchor==null?0.5:opt.anchor,no=T.no,nb=T.nb;
  for(let e=0;e<ep;e++){const gW=new Float32Array(nb*no),gb=new Float32Array(no);
    for(const i of keep){const p=trkProbs(T,X[i]);p[Y[i]]-=1;for(let k=0;k<nb;k++)for(let o=0;o<no;o++)gW[k*no+o]+=X[i][k]*p[o];for(let o=0;o<no;o++)gb[o]+=p[o]}
    for(let j=0;j<gW.length;j++)T.W[j]-=lr*(gW[j]/keep.length+lam*(T.W[j]-T.W0[j]));
    for(let o=0;o<no;o++)T.b[o]-=lr*gb[o]/keep.length}
  /* write back into the serializable model */
  const bytes=a=>{const u=new Uint8Array(a.buffer.slice(0));let s='';for(let i=0;i<u.length;i++)s+=String.fromCharCode(u[i]);return btoa(s)};
  model.layers[0].w=bytes(T.W);model.layers[0].b=bytes(T.b);
  model.learn=model.learn||{pairs:0,rounds:0};model.learn.pairs+=keep.length/2|0;model.learn.rounds++;
  model.name=model.name.replace(/\s*\(learned \d+\)$/,'')+' (learned '+model.learn.rounds+')';
  return {pairs:keep.length/2|0,rounds:model.learn.rounds}}
return {parse,run2d,runSection,mismatch4,b64f32,trackLearned,fitTracker,trkPrep}})();
