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
  const two=model.input==='amp+mismatch4';
  const sec2=two?mismatch4(sec,nx,ns):null;
  if(!_gpuOff){try{const r=await gpuSection(model,sec,sec2,nx,ns,cb,tok);lastEngine='gpu';return r}
    catch(e){if(e&&e.message==='cancel')throw e;lastGpuErr=e}}
  lastEngine='cpu';
  const out=new Float32Array(nx*ns);const cnt=new Float32Array(nx*ns);
  const sy=Math.max(1,(ph/2)|0),sx=Math.max(1,(pw/2)|0);
  let done=0;const total=Math.ceil(ns/sy)*Math.ceil(nx/sx);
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
/* ===== WebGL2 GPU backend: the conv net runs as fragment shaders over a patch atlas
   (all sliding windows drawn in one pass per layer). The CPU path above stays the
   reference and the fallback on any GPU problem. Arithmetic is float32 on GPU, so
   results match the CPU path within a small tolerance, not bit-exactly. ===== */
let _gl=null,_gpuOk=null,_progs=null,_fbo=null,lastGpuErr=null,lastEngine='cpu',_gpuOff=false;
const _ACTM={relu:1,leaky:2,sigmoid:3,tanh:4};
const _VS='#version 300 es\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0.0,1.0);}';
const _FSHEAD='#version 300 es\nprecision highp float;precision highp int;\n';
const _ACTFN=`vec4 doAct(vec4 a,int m){
 if(m==1)return max(a,vec4(0.0));
 if(m==2){vec4 st=step(0.0,a);return a*(0.1+0.9*st);}
 if(m==3)return 1.0/(1.0+exp(-a));
 if(m==4)return vec4(1.0)-2.0/(exp(2.0*a)+1.0);
 return a;}
`;
const _MASK='int rem=cout-(cg<<2);if(rem<4){if(rem<=0)acc.r=0.0;if(rem<=1)acc.g=0.0;if(rem<=2)acc.b=0.0;if(rem<=3)acc.a=0.0;}\n';
const _FS_FIRST=_FSHEAD+`uniform sampler2D inT,wT,bT;
uniform ivec2 secDim,stride,cell,grid;
uniform int cin,kh,kw,offY,offX,padY,padX,cout,actM;
out vec4 o;
`+_ACTFN+`
void main(){
 ivec2 P=ivec2(gl_FragCoord.xy);
 int plane=cell.y*grid.y;
 int cg=P.y/plane,ly0=P.y-cg*plane,py=ly0/cell.y,ly=ly0-py*cell.y,px=P.x/cell.x,lx=P.x-px*cell.x;
 vec4 acc=texelFetch(bT,ivec2(0,cg),0);
 int wx0=px*stride.x-offX,wy0=py*stride.y-offY;
 for(int ci=0;ci<cin;ci++)for(int ky=0;ky<kh;ky++)for(int kz=0;kz<kw;kz++){
  int plx=lx+kz-padX,ply=ly+ky-padY;
  if(plx>=0&&ply>=0&&plx<cell.x&&ply<cell.y){
   int gx=clamp(wx0+plx,0,secDim.x-1),gy=clamp(wy0+ply,0,secDim.y-1);
   acc+=texelFetch(inT,ivec2(gx,gy),0)[ci]*texelFetch(wT,ivec2(kz,(cg*cin+ci)*kh+ky),0);}}
 acc=doAct(acc,actM);
`+_MASK+` o=acc;}
`;
const _FS_CONV=_FSHEAD+`uniform sampler2D inT,wT,bT;
uniform ivec2 cell,grid;
uniform int cin,kh,kw,padY,padX,cout,actM;
out vec4 o;
`+_ACTFN+`
float inA(int ci,int lx,int ly,ivec2 pc,int plane){
 if(lx<0||ly<0||lx>=cell.x||ly>=cell.y)return 0.0;
 return texelFetch(inT,ivec2(pc.x+lx,(ci>>2)*plane+pc.y+ly),0)[ci&3];}
void main(){
 ivec2 P=ivec2(gl_FragCoord.xy);
 int plane=cell.y*grid.y;
 int cg=P.y/plane,ly0=P.y-cg*plane,py=ly0/cell.y,ly=ly0-py*cell.y,px=P.x/cell.x,lx=P.x-px*cell.x;
 ivec2 pc=ivec2(px*cell.x,py*cell.y);
 vec4 acc=texelFetch(bT,ivec2(0,cg),0);
 for(int ci=0;ci<cin;ci++)for(int ky=0;ky<kh;ky++)for(int kz=0;kz<kw;kz++)
  acc+=inA(ci,lx+kz-padX,ly+ky-padY,pc,plane)*texelFetch(wT,ivec2(kz,(cg*cin+ci)*kh+ky),0);
 acc=doAct(acc,actM);
`+_MASK+` o=acc;}
`;
const _FS_ACT=_FSHEAD+`uniform sampler2D inT;
uniform ivec2 cell,grid;
uniform int cout,actM;
out vec4 o;
`+_ACTFN+`
void main(){
 ivec2 P=ivec2(gl_FragCoord.xy);
 vec4 acc=doAct(texelFetch(inT,P,0),actM);
 int cg=P.y/(cell.y*grid.y);
`+_MASK+` o=acc;}
`;
const _FS_POOL=_FSHEAD+`uniform sampler2D inT;
uniform ivec2 cellI,cellO,grid;
uniform int k;
out vec4 o;
void main(){
 ivec2 P=ivec2(gl_FragCoord.xy);
 int planeO=cellO.y*grid.y,planeI=cellI.y*grid.y;
 int cg=P.y/planeO,ly0=P.y-cg*planeO,py=ly0/cellO.y,ly=ly0-py*cellO.y,px=P.x/cellO.x,lx=P.x-px*cellO.x;
 ivec2 base=ivec2(px*cellI.x+lx*k,cg*planeI+py*cellI.y+ly*k);
 vec4 m=texelFetch(inT,base,0);
 for(int dy=0;dy<k;dy++)for(int dz=0;dz<k;dz++)if(dy!=0||dz!=0)m=max(m,texelFetch(inT,base+ivec2(dz,dy),0));
 o=m;}
`;
const _FS_UPS=_FSHEAD+`uniform sampler2D inT;
uniform ivec2 cellI,cellO,grid;
uniform int k;
out vec4 o;
void main(){
 ivec2 P=ivec2(gl_FragCoord.xy);
 int planeO=cellO.y*grid.y,planeI=cellI.y*grid.y;
 int cg=P.y/planeO,ly0=P.y-cg*planeO,py=ly0/cellO.y,ly=ly0-py*cellO.y,px=P.x/cellO.x,lx=P.x-px*cellO.x;
 o=texelFetch(inT,ivec2(px*cellI.x+lx/k,cg*planeI+py*cellI.y+ly/k),0);}
`;
function gpuInfo(){if(_gpuOk===null)try{_gpuInit()}catch(e){_gpuOk={ok:false,reason:String(e&&e.message||e)}}return _gpuOk}
function glKit(){if(!gpuInfo().ok)return null;return {gl:_gl,maxTex:_gpuOk.maxTex,prog:_prog,tex:_tex,drawTo:_drawTo,U:_U}}
function _gpuInit(){
 _gpuOk={ok:false};
 const cv=document.createElement('canvas');
 _gl=cv.getContext('webgl2',{antialias:false,depth:false,stencil:false,alpha:false});
 if(!_gl){_gpuOk.reason='no WebGL2 context';return}
 if(!_gl.getExtension('EXT_color_buffer_float')){_gpuOk.reason='no float render targets';return}
 _progs={convFirst:_prog(_FS_FIRST),conv:_prog(_FS_CONV),act:_prog(_FS_ACT),pool:_prog(_FS_POOL),ups:_prog(_FS_UPS)};
 _gpuOk={ok:true,maxTex:_gl.getParameter(_gl.MAX_TEXTURE_SIZE)}}
function _prog(fsSrc){const gl=_gl;
 const mk=(t,src)=>{const sh=gl.createShader(t);gl.shaderSource(sh,src);gl.compileShader(sh);
  if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw new Error('shader compile: '+gl.getShaderInfoLog(sh));return sh};
 const p=gl.createProgram();gl.attachShader(p,mk(gl.VERTEX_SHADER,_VS));gl.attachShader(p,mk(gl.FRAGMENT_SHADER,fsSrc));gl.linkProgram(p);
 if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error('program link: '+gl.getProgramInfoLog(p));
 return {p,u:{}}}
function _U(pr,n){if(!(n in pr.u))pr.u[n]=_gl.getUniformLocation(pr.p,n);return pr.u[n]}
function _tex(w,h,data){const gl=_gl,t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,w,h,0,gl.RGBA,gl.FLOAT,data);return t}
function _drawTo(t,w,h){const gl=_gl;if(!_fbo)_fbo=gl.createFramebuffer();
 gl.bindFramebuffer(gl.FRAMEBUFFER,_fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);
 if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new Error('float framebuffer incomplete');
 gl.viewport(0,0,w,h)}
function _gpuConv(cur,L,actM){
 const gl=_gl,pr=cur.first?_progs.convFirst:_progs.conv,kh=L.kh,kw=L.kw,cgN=Math.ceil(L.cout/4);
 const ow=cur.npX*cur.cell[0],oh=cgN*cur.plane;
 if(ow>_gpuOk.maxTex||oh>_gpuOk.maxTex)throw new Error('layer atlas '+ow+'x'+oh+' exceeds max texture '+_gpuOk.maxTex);
 const wd=new Float32Array(kw*cgN*L.cin*kh*4);
 for(let g=0;g<cgN;g++)for(let ci=0;ci<L.cin;ci++)for(let ky=0;ky<kh;ky++)for(let kz=0;kz<kw;kz++)
  for(let c=0;c<4;c++){const co=g*4+c;
   wd[((g*L.cin+ci)*kh+ky)*kw*4+kz*4+c]=co<L.cout?L.w[co*L.cin*kh*kw+ci*kh*kw+ky*kw+kz]:0}
 const bd=new Float32Array(4*cgN);for(let c=0;c<L.cout;c++)bd[c]=L.b[c];
 const wt=_tex(kw,cgN*L.cin*kh,wd),bt=_tex(1,cgN,bd),ot=_tex(ow,oh,null);
 _drawTo(ot,ow,oh);gl.useProgram(pr.p);
 gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,cur.tex);gl.uniform1i(_U(pr,'inT'),0);
 gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,wt);gl.uniform1i(_U(pr,'wT'),1);
 gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,bt);gl.uniform1i(_U(pr,'bT'),2);
 gl.uniform2i(_U(pr,'cell'),cur.cell[0],cur.cell[1]);gl.uniform2i(_U(pr,'grid'),cur.npX,cur.npY);
 gl.uniform1i(_U(pr,'cin'),L.cin);gl.uniform1i(_U(pr,'kh'),kh);gl.uniform1i(_U(pr,'kw'),kw);
 gl.uniform1i(_U(pr,'padY'),(kh-1)>>1);gl.uniform1i(_U(pr,'padX'),(kw-1)>>1);
 gl.uniform1i(_U(pr,'cout'),L.cout);gl.uniform1i(_U(pr,'actM'),actM);
 if(cur.first){gl.uniform2i(_U(pr,'secDim'),cur.secDim[0],cur.secDim[1]);gl.uniform2i(_U(pr,'stride'),cur.stride[0],cur.stride[1]);
  gl.uniform1i(_U(pr,'offY'),cur.offY);gl.uniform1i(_U(pr,'offX'),cur.offX)}
 gl.drawArrays(gl.TRIANGLES,0,3);
 gl.deleteTexture(wt);gl.deleteTexture(bt);gl.deleteTexture(cur.tex);
 return {tex:ot,w:ow,h:oh,cell:cur.cell,plane:cur.plane,npX:cur.npX,npY:cur.npY,cin:L.cout,first:false}}
function _gpuSimple(cur,pr,outCell,mul){const gl=_gl;
 const cg=Math.ceil(cur.cin/4);
 const ow=cur.npX*outCell[0],planeO=cur.npY*outCell[1],oh=cg*planeO;
 if(ow>_gpuOk.maxTex||oh>_gpuOk.maxTex)throw new Error('layer atlas exceeds max texture');
 const ot=_tex(ow,oh,null);_drawTo(ot,ow,oh);gl.useProgram(pr.p);
 gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,cur.tex);gl.uniform1i(_U(pr,'inT'),0);
 gl.uniform2i(_U(pr,'cellI'),cur.cell[0],cur.cell[1]);gl.uniform2i(_U(pr,'cellO'),outCell[0],outCell[1]);
 gl.uniform2i(_U(pr,'grid'),cur.npX,cur.npY);gl.uniform1i(_U(pr,'k'),mul);
 gl.drawArrays(gl.TRIANGLES,0,3);gl.deleteTexture(cur.tex);
 return {tex:ot,w:ow,h:oh,cell:outCell,plane:planeO,npX:cur.npX,npY:cur.npY,cin:cur.cin,first:false}}
async function gpuSection(model,sec,sec2,nx,ns,cb,tok){
 if(_gpuOff)throw new Error('gpu disabled');
 if(!gpuInfo().ok)throw new Error('no GPU backend: '+(_gpuOk&&_gpuOk.reason||''));
 const gl=_gl;
 const ph=model.patch?model.patch[0]:65,pw=model.patch[1]?model.patch[1]:65;
 const sy=Math.max(1,(ph/2)|0),sx=Math.max(1,(pw/2)|0);
 const npY=Math.ceil(ns/sy),npX=Math.ceil(nx/sx);
 const cin0=sec2?2:1;
 if(npX*pw>_gpuOk.maxTex||npY*ph>_gpuOk.maxTex)throw new Error('patch atlas too large for GPU textures');
 const sd=new Float32Array(nx*ns*4);
 for(let x=0;x<nx;x++)for(let y=0;y<ns;y++){const o=(y*nx+x)*4,i=x*ns+y;sd[o]=sec[i];if(sec2)sd[o+1]=sec2[i]}
 let cur={tex:_tex(nx,ns,sd),w:npX*pw,h:npY*ph,cell:[pw,ph],plane:npY*ph,npX,npY,cin:cin0,first:true,
   secDim:[nx,ns],stride:[sx,sy],offY:ph>>1,offX:pw>>1};
 const layers=model.layers;
 for(let li=0;li<layers.length;li++){
  if(tok&&tok.cancel)throw new Error('cancel');
  const L=layers[li];
  if(L.op==='conv2d'){
   if(cur.first&&L.cin!==cin0)throw new Error('first conv cin '+L.cin+' != input channels '+cin0);
   let actM=0;const N=layers[li+1];if(N&&_ACTM[N.op]){actM=_ACTM[N.op];li++}
   cur=_gpuConv(cur,L,actM)}
  else if(_ACTM[L.op]){
   const cg=Math.ceil(cur.cin/4);const ot=_tex(cur.w,cur.h,null);_drawTo(ot,cur.w,cur.h);
   const pr=_progs.act;gl.useProgram(pr.p);
   gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,cur.tex);gl.uniform1i(_U(pr,'inT'),0);
   gl.uniform2i(_U(pr,'cell'),cur.cell[0],cur.cell[1]);gl.uniform2i(_U(pr,'grid'),cur.npX,cur.npY);
   gl.uniform1i(_U(pr,'cout'),cur.cin);gl.uniform1i(_U(pr,'actM'),_ACTM[L.op]);
   gl.drawArrays(gl.TRIANGLES,0,3);gl.deleteTexture(cur.tex);cur.tex=ot;cur.h=cg*cur.plane}
  else if(L.op==='maxpool'){const k=L.k||2,cO=[cur.cell[0]/k|0,cur.cell[1]/k|0];
   if(cO[0]<1||cO[1]<1)throw new Error('maxpool shrinks a patch cell to zero');cur=_gpuSimple(cur,_progs.pool,cO,k)}
  else if(L.op==='upsample'){const k=L.k||2;cur=_gpuSimple(cur,_progs.ups,[cur.cell[0]*k,cur.cell[1]*k],k)}
  else throw new Error('gpu: unsupported layer op '+L.op);
  if(cb)cb((li+1)/layers.length*0.95);
  await new Promise(r=>setTimeout(r,0))}
 if(cur.cin!==1)throw new Error('model must end with 1 channel, got '+cur.cin);
 if(cur.cell[0]!==pw||cur.cell[1]!==ph)throw new Error('model changed the patch size');
 _drawTo(cur.tex,cur.w,cur.h);
 const rb=new Float32Array(cur.w*cur.h*4);
 gl.readPixels(0,0,cur.w,cur.h,gl.RGBA,gl.FLOAT,rb);
 gl.deleteTexture(cur.tex);
 const out=new Float32Array(nx*ns),cnt=new Float32Array(nx*ns);
 const offY=ph>>1,offX=pw>>1;
 for(let py=0;py<npY;py++)for(let px=0;px<npX;px++){
  const bx=px*pw,by=py*ph;
  for(let ly=0;ly<ph;ly++){const yy=py*sy+ly-offY;if(yy<0||yy>=ns)continue;
   const ro=((by+ly)*cur.w+bx)*4;
   for(let lx=0;lx<pw;lx++){const xx=px*sx+lx-offX;if(xx<0||xx>=nx)continue;
    out[xx*ns+yy]+=rb[ro+lx*4];cnt[xx*ns+yy]++}}}
 for(let i=0;i<out.length;i++)out[i]/=cnt[i]||1;
 if(cb)cb(1);
 return out}
return {parse,run2d,runSection,mismatch4,b64f32,trackLearned,fitTracker,trkPrep,gpuInfo,glKit,
 get lastEngine(){return lastEngine},get lastGpuError(){return lastGpuErr},
 set gpuOff(v){_gpuOff=!!v},get gpuOff(){return _gpuOff}}})();
