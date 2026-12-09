/**
 * SketchBox — Noir / Light Flood (Variant 04, approved preset).
 * Extracted from the standalone WebGL preview; no external dependencies.
 * Prepare before showing the window; call play() ONLY after await window.show().
 */
export const NOIR_04 = Object.freeze({
  duration: 2800,
  floodStart: 1800,
  floodEnd: 2500,
  angle: 180,
  spread: 1.80,
  grain: 0.92,
  grainSize: 0.80,
  background: '#0E0E0D',
  workspace: '#F2F0EC',
});

const W = 640, H = 400, N = W * H;
const clamp = x => Math.max(0, Math.min(1, x));
const sm = (a, b, t) => { const z = clamp((t-a)/(b-a)); return z*z*(3-2*z); };
const GLYPH = 'M674 422 H588 C582 384 553 361 511 361 C466 361 435 381 435 414 C435 439 456 451 493 461 L546 474 C628 494 681 534 681 607 C681 684 613 735 511 735 C411 735 342 684 337 602 H423 C430 647 465 665 510 665 C558 665 593 643 593 606 C593 581 570 565 531 554 L491 544 C401 524 347 486 347 413 C347 339 416 289 511 289 C607 289 673 341 674 422 Z';
const VS = `attribute vec2 a; varying vec2 uv; void main(){uv=vec2((a.x+1.0)*.5,(1.0-a.y)*.5);gl_Position=vec4(a,0.,1.);}`;
const FS = `precision highp float;varying vec2 uv;uniform sampler2D sdf;uniform vec2 dir;uniform float exposure,spread,grain,grainSize,reveal,sweep;const vec2 res=vec2(640.,400.);
float sd(vec2 q){vec2 v=texture2D(sdf,q/res).rg;return (v.r*65280.+v.g*255.)/65535.*320.-64.;}
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){vec2 p=uv*res;float d=max(0.,sd(p));float facing=(sd(p+dir*12.)-sd(p-dir*12.))/24.;float f=smoothstep(-.13,.94,facing);float width=(12.+66.*pow(f,1.25))*spread;float rim=pow(f,1.65)*exp(-pow(d/max(width,1.),1.35))*(1.-smoothstep(.95,1.85,d/max(width,1.)));float core=pow(f,2.2)*exp(-d/(7.5*spread));float tonal=clamp((.89*rim+.11*core)*exposure,0.,1.);tonal*=smoothstep(0.,36.,min(min(p.x,res.x-p.x),min(p.y,res.y-p.y)));vec2 gp=gl_FragCoord.xy/max(grainSize,.5);float n=(hash(floor(gp))+hash(floor(gp)+vec2(71.,19.))-.999);float amount=grain*.19*smoothstep(.003,.12,tonal)*(1.-.63*tonal);float light=clamp(tonal+n*amount,0.,1.);vec3 col=mix(vec3(14.,14.,13.)/255.,vec3(242.,240.,236.)/255.,light);float mask=texture2D(sdf,uv).b;col=mix(col,vec3(18.,18.,17.)/255.,mask);vec2 delta=p-res*.5-dir*58.;float along=dot(delta,dir);float across=dot(delta,vec2(-dir.y,dir.x));float q=length(vec2(along,across*.82));float radius=sweep*650.-90.;float wave=smoothstep(0.,.12,sweep)*(1.-smoothstep(radius-60.,radius+130.,q));float flood=clamp(.965+n*grain*.15,0.,1.);vec3 floodColor=mix(vec3(14.,14.,13.)/255.,vec3(242.,240.,236.)/255.,flood);col=mix(col,floodColor,wave);col=mix(col,vec3(242.,240.,236.)/255.,reveal);gl_FragColor=vec4(col,1.);}`;

function geometry() {
  const m = document.createElement('canvas');
  m.width = W; m.height = H;
  const g = m.getContext('2d');
  if (!g) throw new Error('Cannot create logo mask');
  g.translate(W/2-509*220/446, H/2-512*220/446);
  g.scale(220/446, 220/446);
  g.fill(new Path2D(GLYPH));
  const raw = g.getImageData(0,0,W,H).data;
  const mask = new Uint8Array(N), X = new Int16Array(N), Y = new Int16Array(N), ds = new Float32Array(N);
  X.fill(-1); Y.fill(-1); ds.fill(1e9);
  for(let i=0;i<N;i++) mask[i]=raw[i*4+3]>127?1:0;
  for(let y=1;y<H-1;y++) for(let x=1;x<W-1;x++) {
    const i=y*W+x;
    if(mask[i]!==mask[i-1]||mask[i]!==mask[i+1]||mask[i]!==mask[i-W]||mask[i]!==mask[i+W]) {
      X[i]=x; Y[i]=y; ds[i]=0;
    }
  }
  function up(x,y,dx,dy) {
    const i=y*W+x,j=(y+dy)*W+x+dx;
    if(X[j]<0)return;
    const d=(x-X[j])**2+(y-Y[j])**2;
    if(d<ds[i]){ds[i]=d;X[i]=X[j];Y[i]=Y[j];}
  }
  for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){up(x,y,-1,0);up(x,y,-1,-1);up(x,y,0,-1);up(x,y,1,-1);}
  for(let y=H-2;y>0;y--)for(let x=W-2;x>0;x--){up(x,y,1,0);up(x,y,1,1);up(x,y,0,1);up(x,y,-1,1);}
  const tex=new Uint8Array(N*4), sdf=new Float32Array(N);
  for(let i=0;i<N;i++){
    const d=(Math.sqrt(ds[i])+.5)*(mask[i]?-1:1),v=Math.round(clamp((d+64)/320)*65535);
    sdf[i]=d; tex[i*4]=v>>8;tex[i*4+1]=v&255;tex[i*4+2]=raw[i*4+3];tex[i*4+3]=255;
  }
  return {tex,sdf,raw};
}

function motion(t) {
  const angle=(NOIR_04.angle-155*(1-sm(160,1900,t))+58*sm(1800,2500,t))*Math.PI/180;
  return {ux:Math.cos(angle),uy:Math.sin(angle),exposure:sm(100,800,t)*(.8+.2*sm(850,1850,t)),
    sweep:clamp((t-1800)/700),reveal:sm(2500,2800,t)};
}

function makeCanvas(host,w,h){
  const c=document.createElement('canvas');c.width=w;c.height=h;
  c.setAttribute('aria-hidden','true');
  Object.assign(c.style,{display:'block',width:'100%',height:'100%',objectFit:'cover',background:NOIR_04.background});
  host.appendChild(c);return c;
}

function gpuRenderer(c,geo) {
  const gl=c.getContext('webgl',{alpha:false,antialias:false});
  if(!gl) throw new Error('WebGL unavailable');
  const shaders=[]; let program=null, buffer=null, texture=null;
  function cleanup(){if(texture)gl.deleteTexture(texture);if(buffer)gl.deleteBuffer(buffer);if(program)gl.deleteProgram(program);for(const s of shaders)gl.deleteShader(s);}
  try {
    function shader(type,src){const s=gl.createShader(type);shaders.push(s);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;}
    program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,VS));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,FS));gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));gl.useProgram(program);
    buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    const a=gl.getAttribLocation(program,'a');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
    texture=gl.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,W,H,0,gl.RGBA,gl.UNSIGNED_BYTE,geo.tex);
    for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
    gl.uniform1i(gl.getUniformLocation(program,'sdf'),0);
    const U={};for(const k of ['dir','exposure','spread','grain','grainSize','reveal','sweep'])U[k]=gl.getUniformLocation(program,k);
    gl.uniform1f(U.spread,NOIR_04.spread);gl.uniform1f(U.grain,NOIR_04.grain);gl.uniform1f(U.grainSize,NOIR_04.grainSize*1.3);
    return {draw(t){const m=motion(t);gl.viewport(0,0,c.width,c.height);gl.uniform2f(U.dir,m.ux,m.uy);gl.uniform1f(U.exposure,m.exposure);gl.uniform1f(U.reveal,m.reveal);gl.uniform1f(U.sweep,m.sweep);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);},dispose:cleanup};
  } catch(e){cleanup();throw e;}
}

// Canvas fallback: same tonal model, fixed grain, no particles or blur.
function cpuRenderer(c,geo){
  const ctx=c.getContext('2d');if(!ctx)throw new Error('Canvas unavailable');
  const iw=c.width,ih=c.height,M=iw*ih,img=ctx.createImageData(iw,ih);
  const dist=new Float32Array(M),nx=new Float32Array(M),ny=new Float32Array(M),coverage=new Float32Array(M),noise=new Float32Array(M),edge=new Float32Array(M);
  let seed=1739;const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  function index(x,y){return Math.round(Math.max(0,Math.min(H-1,y)))*W+Math.round(Math.max(0,Math.min(W-1,x)));}
  const sd=(x,y)=>geo.sdf[index(x,y)];
  for(let y=0;y<ih;y++)for(let x=0;x<iw;x++){
    const i=y*iw+x,px=x*W/iw,py=y*H/ih;dist[i]=Math.max(0,sd(px,py));nx[i]=(sd(px+12,py)-sd(px-12,py))/24;ny[i]=(sd(px,py+12)-sd(px,py-12))/24;coverage[i]=geo.raw[index(px,py)*4+3]/255;noise[i]=rand()+rand()-1;edge[i]=sm(0,54,Math.min(x,iw-1-x,y,ih-1-y));img.data[i*4+3]=255;
  }
  const spread=NOIR_04.spread,grain=NOIR_04.grain,scale=NOIR_04.grainSize/.85;
  return {draw(t){
    const {ux,uy,exposure,sweep,reveal}=motion(t),radius=sweep*650-90,gate=sm(0,.12,sweep);
    for(let y=0;y<ih;y++)for(let x=0;x<iw;x++){
      const i=y*iw+x,d=dist[i],f=sm(-.13,.94,nx[i]*ux+ny[i]*uy),w=(12+66*f**1.25)*spread,q=d/w;
      const tone=(.89*f**1.65*Math.exp(-(q**1.35))*(1-sm(.95,1.85,q))+.11*f**2.2*Math.exp(-d/(7.5*spread)))*exposure*edge[i];
      const ni=(Math.floor(x/scale)%iw)+(Math.floor(y/scale)%ih)*iw,n=noise[ni],light=clamp(tone+n*grain*.19*sm(.003,.12,tone)*(1-.63*tone)),a=coverage[i];
      const px=x*W/iw-W/2-ux*58,py=y*H/ih-H/2-uy*58,along=px*ux+py*uy,across=-px*uy+py*ux;
      const wave=gate*(1-sm(radius-60,radius+130,Math.hypot(along,across*.82))),flood=clamp(.965+n*grain*.15),base=light*(1-a)+4/228*a;
      const v=(base*(1-wave)+flood*wave)*(1-reveal)+reveal,k=i*4;
      img.data[k]=14+228*v;img.data[k+1]=14+226*v;img.data[k+2]=13+223*v;
    }
    ctx.putImageData(img,0,0);
  },dispose(){}};
}

/** @param {HTMLElement} host fullscreen overlay owned by the caller */
export function createNoirSplash(host) {
  const geo=geometry();
  let c=makeCanvas(host,1280,800),renderer;
  try{renderer=gpuRenderer(c,geo);}catch(e){c.remove();c=makeCanvas(host,960,600);renderer=cpuRenderer(c,geo);}
  let raf=0,disposed=false,pending=null,settle=null;
  renderer.draw(0); // prepare a static dark frame; no animation yet
  return {
    // Play once. The caller must await getCurrentWindow().show() first.
    play(){
      if(disposed)return Promise.resolve(false);
      if(pending)return pending;
      pending=new Promise(resolve=>{
        settle=resolve;let start=null;
        function frame(now){
          if(disposed)return;
          if(start===null)start=now;
          const t=Math.min(NOIR_04.duration,now-start);
          renderer.draw(t);
          if(t<NOIR_04.duration){raf=requestAnimationFrame(frame);return;}
          raf=0;settle=null;resolve(true);
        }
        raf=requestAnimationFrame(frame);
      });
      return pending;
    },
    dispose(){if(disposed)return;disposed=true;cancelAnimationFrame(raf);if(settle)settle(false);settle=null;renderer.dispose();c.remove();}
  };
}
