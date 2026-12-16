/* Нощният път: собствена WebGL сцена без библиотеки.
   Всичко (кола, платформа, път, Витоша) е геометрия от този файл, няма външни модели или снимки.
   API: window.RoadScene = { ok, mount(el), setProgress(p), setMode('ride'|'lab'), setLab({view, place}), start(), stop() } */
(function () {
'use strict';
var canvas = document.createElement('canvas');
canvas.className = 'road-canvas';
canvas.setAttribute('aria-hidden', 'true');
var gl = canvas.getContext('webgl', { alpha: false, antialias: true, powerPreference: 'default' });
if (!gl) { window.RoadScene = { ok: false }; return; }

var coarse = matchMedia('(pointer: coarse)').matches;
var still = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- matrices (column-major) ---------- */
function ident() { return [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; }
function mul(a, b) { var o = new Array(16); for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3]; return o; }
function T(x, y, z) { return [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]; }
function S(x, y, z) { return [x,0,0,0, 0,y,0,0, 0,0,z,0, 0,0,0,1]; }
function RX(a) { var c = Math.cos(a), s = Math.sin(a); return [1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]; }
function RY(a) { var c = Math.cos(a), s = Math.sin(a); return [c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]; }
function RZ(a) { var c = Math.cos(a), s = Math.sin(a); return [c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]; }
function pt(m, v) { return [m[0]*v[0]+m[4]*v[1]+m[8]*v[2]+m[12], m[1]*v[0]+m[5]*v[1]+m[9]*v[2]+m[13], m[2]*v[0]+m[6]*v[1]+m[10]*v[2]+m[14]]; }
function sub(a, b) { return [a[0]-b[0], a[1]-b[1], a[2]-b[2]]; }
function cross(a, b) { return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; }
function norm(a) { var l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0]/l, a[1]/l, a[2]/l]; }
function dot(a, b) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]; }
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function lerp(a, b, t) { return a + (b - a) * t; }
function lerp3(a, b, t) { return [lerp(a[0],b[0],t), lerp(a[1],b[1],t), lerp(a[2],b[2],t)]; }
function seg(p, a, b) { return clamp((p - a) / (b - a), 0, 1); }
function ease(t) { return t * t * (3 - 2 * t); }
function rnd(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

/* ---------- shaders ---------- */
var COMMON = [
'precision highp float;',
'uniform float u_time; uniform vec3 u_cam, u_hor, u_zen, u_sunC, u_sunD, u_amb; uniform float u_fog, u_day, u_alp;',
'uniform vec3 u_hlP, u_hlD, u_wkP, u_hzP, u_bcP; uniform vec2 u_bcD; uniform float u_hlI, u_wkI, u_hzI, u_bcI;',
'float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }',
'float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }',
'vec3 sky(vec3 d){ float h=max(abs(d.y),0.); vec3 c=mix(u_hor,u_zen,1.-exp(-h*4.2)); float s=max(dot(d,u_sunD),0.);',
'  c+=u_sunC*(pow(s,6.)*.16+pow(s,40.)*.35+pow(s,900.)*5.)*u_day; return c; }',
'vec3 lampsAt(vec3 P, vec3 N, float wrap){ vec3 L=vec3(0.);',
'  vec3 v=P-u_hlP; float d=length(v); vec3 n=v/d; float c=dot(n,u_hlD);',
'  L+=vec3(1.,.95,.84)*u_hlI*(smoothstep(.80,.99,c)*1.+smoothstep(.95,.999,c)*1.6)/(1.+.006*d*d)*max(mix(dot(N,-n),1.,wrap),0.);',
'  v=P-u_wkP; d=length(v); n=v/d; L+=vec3(.92,.97,1.)*u_wkI*smoothstep(-.1,.75,dot(n,normalize(vec3(-1.,-.55,0.))))/(1.+.07*d*d)*max(mix(dot(N,-n),1.,wrap),0.);',
'  for(int i=0;i<2;i++){ vec3 q=u_hzP+vec3(i==0?2.2:-2.2,.66,u_cam.z>u_hzP.z?.95:-.95); v=P-q; d=length(v); L+=vec3(1.,.36,.04)*u_hzI*.85/(.95+d*d*.70)*max(mix(dot(N,-v/d),1.,max(wrap,.35)),0.); }',
'  v=P-u_bcP; d=length(v); float b=max(dot(normalize(v.xz+vec2(1e-4)),u_bcD),0.); float b2=max(dot(normalize(v.xz+vec2(1e-4)),-u_bcD),0.); L+=vec3(1.,.5,.07)*u_bcI*(pow(b,10.)+pow(b2,10.))*7./(1.+d*d*.10)*max(mix(dot(N,-v/d),1.,max(wrap,.25)),0.);',
'  return L; }',
'vec3 fogged(vec3 c, vec3 P){ vec3 v=P-u_cam; float d=length(v); float f=1.-exp(-d*u_fog); return mix(c, sky(normalize(vec3(v.x,max(v.y,0.)*.4,v.z))), f); }',
'vec3 tone(vec3 c){ c*=1.30; c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.); return pow(c,vec3(.4545)); }'
].join('\n');

var SRC = {
  sky: ['attribute vec2 a_p; varying vec2 v_p; void main(){ v_p=a_p; gl_Position=vec4(a_p,.9999,1.); }',
    COMMON + [
    'varying vec2 v_p; uniform vec3 u_fw,u_rt,u_up; uniform vec4 u_lens; uniform float u_ang;',
    'float ridge(float a){ float m=.040+.105*exp(-pow((a+.10)/.50,2.))+.055*exp(-pow((a-.52)/.30,2.))+.050*exp(-pow((a+.95)/.34,2.))+.052*exp(-pow((abs(a)-1.75)/.36,2.));',
    '  m+=.012*sin(a*9.)+.006*sin(a*23.+1.)+.003*sin(a*61.); return m*(1.+u_alp*.9)+u_alp*.03*abs(sin(a*7.+.6)); }',
    'void main(){ vec2 q=(v_p+u_lens.zw)*u_lens.xy; vec3 d=normalize(u_fw+u_rt*q.x+u_up*q.y); vec3 c=sky(d);',
    '  float a=atan(d.x,-d.z); float e=d.y; float night=1.-u_day;',
    '  vec2 sp=vec2(a*90.,e*90.); vec2 ip=floor(sp); float st=hash(ip); vec2 o=fract(sp)-.5-.6*(vec2(hash(ip+3.),hash(ip+7.))-.5);',
    '  c+=vec3(.8,.88,1.)*step(.93,st)*smoothstep(2.4*u_ang*90.,0.,length(o))*night*smoothstep(.05,.35,e)*(.3+.7*hash(ip+11.));',
    '  float r=ridge(a); float m=smoothstep(u_ang,-u_ang,abs(e)-r); vec3 snow=mix(u_hor*.62+vec3(.004,.006,.012),vec3(.62,.72,.9),u_day*.75);',
    '  float tex=.6*vn(vec2(a*34.+e*60.,e*70.))+.4*vn(vec2(a*120.-e*90.,e*190.)); vec3 mc=mix(u_hor*.26+u_zen*.3,snow,smoothstep(.62,1.02,e/max(r,.001)*(.55+r*3.6)+(tex-.5)*.8));',
    '  mc=mix(mc,u_hor,.04+.30*u_day+.55*smoothstep(.045,.0,abs(e))); c=mix(c,mc,m);',
    '  if(e>0.&&e<.05){ vec2 g=vec2(a*340.,e*640.); vec2 ig=floor(g); float l=hash(ig+21.); float dens=smoothstep(.034,.0,e-.012*vn(vec2(a*9.,1.)))*smoothstep(.25,.75,vn(vec2(a*6.,3.)))*1.5+.12*smoothstep(.02,.0,e);',
    '    float on=step(1.-.24*dens,l); vec2 f=fract(g)-.5; float tw=.75+.25*sin(u_time*1.7+l*80.); c+=mix(vec3(1.,.72,.38),vec3(.75,.86,1.),step(.5,hash(ig+5.)))*on*exp(-dot(f,f)*14.)*.95*tw*night; }',
    '  c+=vec3(.22,.115,.075)*exp(-abs(e)*24.)*exp(-a*a*.8)*night;',
    '  gl_FragColor=vec4(tone(c)+(hash(gl_FragCoord.xy*.37)-.5)/170.,1.); }'].join('\n')],

  mesh: [[
    'attribute vec3 a_p,a_n,a_c; attribute vec2 a_m; uniform mat4 u_vp,u_m; uniform float u_mir; uniform vec3 u_em[8]; uniform vec3 u_paint;',
    'varying vec3 v_P,v_N,v_c,v_e,v_l; varying float v_g;',
    'void main(){ vec4 P=u_m*vec4(a_p,1.); v_P=P.xyz; v_l=a_p; v_N=mat3(u_m[0].xyz,u_m[1].xyz,u_m[2].xyz)*a_n; v_g=a_m.y; v_c=a_m.y>.95?a_c*u_paint:a_c; v_e=u_em[int(a_m.x+.5)]; P.y*=u_mir; gl_Position=u_vp*P; }'].join('\n'),
    COMMON + [
    'varying vec3 v_P,v_N,v_c,v_e,v_l; varying float v_g; uniform float u_sn; uniform vec3 u_paint;',
    'float ggx(float nh,float r){ float a=r*r; a*=a; float d=nh*nh*(a-1.)+1.; return a/(3.1416*d*d); }',
    'vec3 spec1(vec3 q,vec3 I,vec3 P,vec3 N,vec3 V,float r){ vec3 l=q-P; float d=length(l); l/=d; float nl=max(dot(N,l),0.); return I*nl*min(ggx(max(dot(N,normalize(l+V)),0.),r),60.)/(1.+.05*d*d); }',
    'vec3 world(vec3 P, vec3 R){ if(R.y>0.){ vec3 c=sky(R); float a=atan(R.x,-R.z); float h=.10+.07*vn(vec2(a*7.,2.))+.05*vn(vec2(a*31.,5.)); c=mix(u_hor*.16,c,smoothstep(h-.03,h+.05,R.y)); c+=u_hor*1.2*smoothstep(.22,.5,R.y)*smoothstep(.95,.5,R.y); return c; }',
    '  float t=max(P.y,.02)/max(-R.y,.03); vec3 g=P+R*t; float sn=max(smoothstep(1.7,2.4,g.z),smoothstep(-9.6,-10.2,g.z)); vec3 alb=mix(vec3(.045,.05,.06),vec3(.62,.67,.74),sn); vec3 c=alb*(u_amb+u_sunC*max(u_sunD.y,0.)*.7+lampsAt(g,vec3(0.,1.,0.),.3)); return mix(c,u_hor*.35,1.-exp(-t*.05)); }',
    'void main(){ vec3 V=normalize(u_cam-v_P); vec3 N=normalize(v_N); if(dot(N,V)<0.)N=-N;',
    '  float gl=abs(v_g); vec3 alb=v_c; float low=smoothstep(-.1,.75,v_P.y);',
    '  if(v_g<0.){ N=normalize(v_N); if(N.y<0.)N=-N; float h=vn(v_P.xz*3.1), h2=vn(v_P.xz*9.+4.), h3=vn(v_P.xz*27.); N=normalize(N+vec3(h-.5,0.,h2-.5)*.45+vec3(h2-.5,0.,h3-.5)*.35); float dist=length(u_cam-v_P); alb*=.78+.16*h+.12*h2; vec3 L=u_amb*(.72+.28*N.y)+u_sunC*max(dot(N,u_sunD)*.8+.2,0.)+lampsAt(v_P,N,.22); vec3 c=alb*L; vec2 gc=v_P.xz*70.; float sp=step(.988,hash(floor(gc)))*smoothstep(.45,.1,length(fract(gc)-.5)); c+=sp*L*.9*exp(-dist*.28); gl_FragColor=vec4(tone(fogged(c,v_P)),1.); return; }',
    /* натрупан сняг и влага по горните повърхности */
    '  float sm=0.; if(u_sn>0.){ float q=vn(v_l.xz*vec2(2.3,3.1))*.55+vn(v_l.xz*11.)*.3+vn(v_l.xz*37.)*.15; sm=smoothstep(.50,.62,q+(N.y-.93)*1.5)*u_sn*smoothstep(.55,.8,N.y)*smoothstep(.66,.74,v_l.y)*(gl>.8&&gl<.9?.0:1.); }',
    '  float dirt=(1.-smoothstep(.25,.75,v_l.y+vn(v_l.xy*5.)*.25))*step(.95,v_g)*.55*u_sn; alb=mix(alb,vec3(.13,.13,.135),dirt); gl*=1.-dirt*.7;',
    '  alb=mix(alb,vec3(.66,.71,.79),sm); gl=mix(gl,.02,sm);',
    '  vec3 L=u_amb*(.55+.45*N.y)*mix(.35,1.,low)+u_sunC*max(dot(N,u_sunD),0.)+lampsAt(v_P,N,sm*.2);',
    '  if(N.y<.3) L+=vec3(.6,.66,.75)*(u_amb*.35+lampsAt(vec3(v_P.x,0.,v_P.z)+N*.9,vec3(0.,1.,0.),.3)*.10)*(1.-max(N.y,0.));',
    '  float nv=max(dot(N,V),0.); float fr=.045+.955*pow(1.-nv,5.); vec3 R=reflect(-V,N);',
    '  vec3 env=world(v_P,R); float rough=mix(.50,.13,gl); vec3 f0=mix(vec3(.04),v_c*1.2,step(.45,gl)*step(gl,.82)*.55);',
    '  vec3 c=alb*L*(1.-fr*gl); c+=env*gl*(fr*1.25+f0);',
    '  if(v_g>.95) c+=u_paint*(1.-sm)*pow(nv,3.)*env*.28;',
    '  vec3 sp=spec1(u_wkP,vec3(.92,.97,1.)*u_wkI*smoothstep(-.1,.75,dot(normalize(v_P-u_wkP),normalize(vec3(-1.,-.55,0.)))),v_P,N,V,rough);',
    '  sp+=spec1(u_hlP,vec3(1.,.95,.84)*u_hlI*smoothstep(.75,.97,dot(normalize(v_P-u_hlP),u_hlD)),v_P,N,V,rough); float bb=max(dot(normalize(v_P.xz-u_bcP.xz+vec2(1e-4)),u_bcD),0.); sp+=spec1(u_bcP,vec3(1.,.5,.07)*u_bcI*pow(bb,8.)*4.,v_P,N,V,rough);',
    '  sp+=u_sunC*min(ggx(max(dot(N,normalize(u_sunD+V)),0.),rough),40.)*max(dot(N,u_sunD),0.)*.5;',
    '  c+=sp*(fr+.04)*gl*(1.-sm); c+=v_e; gl_FragColor=vec4(tone(fogged(c,v_P)),1.); }'].join('\n')],

  ground: ['attribute vec2 a_p; uniform mat4 u_vp; uniform vec3 u_cam; varying vec3 v_P; void main(){ v_P=vec3(a_p.x*320.+u_cam.x,0.,a_p.y*200.); gl_Position=u_vp*vec4(v_P,1.); }',
    '#extension GL_OES_standard_derivatives : enable\n' + COMMON + [
    'varying vec3 v_P; uniform vec4 u_carB,u_trkB; uniform float u_carY,u_tilt;',
    'float box2(vec2 p, vec2 b){ vec2 q=abs(p)-b; return length(max(q,0.))+min(max(q.x,q.y),0.); }',
    'float shade(vec3 P, vec3 L){ vec3 c=vec3(u_carB.x,u_carY+.85,u_carB.y); vec3 b=vec3(1.9,.55,.82); vec3 rd=L-P; vec3 iv=1./(rd+vec3(1e-4)); vec3 a=(c-b-P)*iv, e=(c+b-P)*iv; vec3 mn=min(a,e),mx=max(a,e);',
    '  float t0=max(max(mn.x,mn.y),max(mn.z,0.)), t1=min(min(mx.x,mx.y),min(mx.z,1.)); return 1.-.92*smoothstep(0.,.10,t1-t0); }',
    'float line(float z, float c, float w){ float f=fwidth(z)*.8+.004; return smoothstep(w+f,w-f,abs(z-c)); }',
    'void main(){ vec3 P=v_P; vec3 V=normalize(u_cam-P); float dist=length(u_cam-P); float far=exp(-dist*.02);',
    '  float n=vn(P.xz*vec2(.35,.9)), n2=vn(P.xz*vec2(3.,9.)), gr=hash(floor(P.xz*60.));',
    '  vec3 alb=vec3(.052,.058,.075)*(.75+.5*n2)+gr*.014*far; float wet=.25+.55*smoothstep(.25,.85,n);',
    '  float tracks=exp(-pow((abs(P.z+3.7)-.85)/.34,2.))+exp(-pow((abs(P.z+7.3)-.85)/.34,2.)); wet=max(wet,tracks*.75);',
    '  float ln=line(P.z,-1.85,.075)+line(P.z,-9.15,.075); float ds=smoothstep(.0,.06,fract(P.x/12.))*smoothstep(.40,.34,fract(P.x/12.)); ln+=line(P.z,-5.5,.065)*ds;',
    '  ln=clamp(ln,0.,1.)*(.72+.28*n2); alb=mix(alb,vec3(.78,.8,.82),ln);',
    '  float edge=(vn(vec2(P.x*.5,3.))*.7+vn(vec2(P.x*2.1,9.))*.28)*(.35+.65*far); float sn=smoothstep(1.75,2.35,P.z-edge*.6)+smoothstep(-9.6,-10.2,P.z+edge*.6); sn=clamp(sn,0.,1.);',
    '  float drift=smoothstep(.60,.9,vn(P.xz*vec2(.22,1.4)+9.))*(.22+.25*smoothstep(-1.,1.6,P.z))*(1.-tracks)*far; sn=max(sn,drift*.45);',
    '  alb=mix(alb,vec3(.645,.69,.765)*(.72+.22*n2+.16*vn(P.xz*vec2(1.1,1.6))+.10*vn(P.xz*14.)*far)+vec3(.5)*step(.988,hash(floor(P.xz*34.)))*exp(-dist*.14),sn); wet*=1.-sn;',
    '  float nd=exp(-dist*.11); vec2 gq=P.xz*62.; float g0=vn(gq); vec2 gA=vec2(vn(gq+vec2(.5,0.))-g0,vn(gq+vec2(0.,.5))-g0)*nd; vec2 sq=P.xz*2.3; float s0=vn(sq)+.45*vn(sq*3.7); vec2 gS=vec2(vn(sq+vec2(.15,0.))+.45*vn(sq*3.7+vec2(.5,0.))-s0,vn(sq+vec2(0.,.15))+.45*vn(sq*3.7+vec2(0.,.5))-s0)*nd;',
    '  vec3 N=normalize(vec3((n2-.5)*.10-gA.x*.16*(1.-sn)-gS.x*1.3*sn,1.,(n-.5)*.08-gA.y*.16*(1.-sn)-gS.y*1.3*sn)); alb*=mix(.80+.40*g0,1.,max(sn,1.-nd));',
    '  float ao=smoothstep(-.25,.75,box2(P.xz-u_carB.xy,vec2(1.75,.62))+u_carY*.8); ao*=smoothstep(-.3,.8,box2(P.xz-u_trkB.xy,vec2(3.5,.85)))*.85+.15; ao=mix(1.,ao,.85);',
    '  vec3 hl=lampsAt(P,N,.32); float sh=mix(1.,shade(P,u_hlP),step(.01,u_hlI)); if(u_wkI>.01) sh*=mix(1.,shade(P,u_wkP),.75);',
    '  vec3 sun=u_sunC*max(dot(N,u_sunD),0.)*(.5+.5*shade(P,P+u_sunD*9.));',
    '  vec3 c=alb*(u_amb*.95*ao+sun+hl*sh*mix(ao,1.,.3));',
    '  c+=vec3(.9,.95,1.)*ln*.05*(1.-u_day);',
    '  float fr=pow(1.-max(V.y,0.),4.); vec3 R=reflect(-V,N); vec3 hv=normalize(P-u_hlP); c+=vec3(1.,.95,.85)*u_hlI*pow(max(dot(R,-hv),0.),60.)*wet*.35*sh;',
    '  float al=1.-wet*(.16+.62*fr)*(1.-u_day*.55); al=mix(al,1.,smoothstep(.0,1.,1.-exp(-dist*u_fog)));',
    '  gl_FragColor=vec4(tone(fogged(c,P)),al); }'].join('\n')],

  tex: ['attribute vec3 a_p; attribute vec2 a_uv; attribute vec3 a_n; uniform mat4 u_vp,u_m; uniform float u_mir; varying vec2 v_uv; varying vec3 v_P,v_N; void main(){ vec4 P=u_m*vec4(a_p,1.); v_P=P.xyz; v_N=mat3(u_m[0].xyz,u_m[1].xyz,u_m[2].xyz)*a_n; v_uv=a_uv; P.y*=u_mir; gl_Position=u_vp*P; }',
    '#extension GL_OES_standard_derivatives : enable\n' + COMMON + ['varying vec2 v_uv; varying vec3 v_P,v_N; uniform sampler2D u_tx; uniform float u_self,u_leaf;',
    'void main(){ vec4 t=texture2D(u_tx,v_uv); float al=1.; if(u_leaf>.5){ al=clamp((t.a-.38)/max(fwidth(t.a),.08)+.5,0.,1.); if(al<.05)discard; t.rgb/=max(t.a,.3); } else if(t.a<.4)discard; vec3 V=normalize(u_cam-v_P); vec3 N=normalize(v_N); if(dot(N,V)<0.)N=-N; vec3 a=t.rgb*t.rgb; vec3 c=a*(u_amb*(.9+u_leaf*.3)+u_sunC*mix(max(dot(N,u_sunD),0.),.32,u_leaf)+lampsAt(v_P,N,.1+.5*u_leaf)*1.3)+a*u_self; gl_FragColor=vec4(tone(fogged(c,v_P)),al); }'].join('\n')],

  glow: ['attribute vec2 a_p; uniform mat4 u_vp; uniform vec3 u_c,u_rt,u_up; uniform vec2 u_s; varying vec2 v_p; void main(){ v_p=a_p; gl_Position=u_vp*vec4(u_c+u_rt*a_p.x*u_s.x+u_up*a_p.y*u_s.y,1.); }',
    'precision highp float; varying vec2 v_p; uniform vec3 u_col; uniform float u_star; void main(){ float d=length(v_p); float g=pow(max(1.-d,0.),3.)*.55+exp(-d*d*70.)*1.6; g+=u_star*(exp(-abs(v_p.y)*46.)*pow(max(1.-abs(v_p.x),0.),4.))*.45; gl_FragColor=vec4(u_col*g,1.); }'],

  beam: ['attribute vec3 a_p,a_n; attribute float a_t; uniform mat4 u_vp,u_m; uniform vec3 u_cam; varying float v_t,v_f; void main(){ vec4 P=u_m*vec4(a_p,1.); vec3 n=normalize(mat3(u_m[0].xyz,u_m[1].xyz,u_m[2].xyz)*a_n); v_t=a_t; v_f=abs(dot(n,normalize(u_cam-P.xyz))); gl_Position=u_vp*P; }',
    'precision highp float; varying float v_t,v_f; uniform vec3 u_col; void main(){ float a=pow(1.-v_t,1.7)*pow(v_f,2.2)*smoothstep(0.,.03,v_t); gl_FragColor=vec4(u_col*a,1.); }'],

  snow: ['attribute vec4 a_s; uniform mat4 u_vp; uniform float u_px;' + COMMON.replace('precision highp float;', '') + 'varying float v_a; varying vec3 v_c; void main(){ vec3 B=vec3(34.,13.,26.); vec3 v=vec3(-1.5-a_s.w*1.3,-1.15-a_s.w*.9,.5); vec3 p=a_s.xyz*B+v*u_time+vec3(sin(u_time*.9+a_s.w*40.)*.35,0.,cos(u_time*.7+a_s.x*30.)*.3); vec3 c=vec3(u_cam.x,5.6,u_cam.z); p=mod(p-c+B*.5,B)-B*.5+c; vec3 L=u_hor*1.1+lampsAt(p,vec3(0.,1.,0.),1.)*1.1; v_c=1.-exp(-L*1.4); gl_Position=u_vp*vec4(p,1.); float w=max(gl_Position.w,.3); v_a=(.8)*smoothstep(26.,6.,w)*smoothstep(.5,2.2,w)*step(0.,p.y); gl_PointSize=clamp(u_px*(.024+.026*a_s.w)/w,1.,u_px*.016); }',
    'precision highp float; varying float v_a; varying vec3 v_c; uniform float u_k; void main(){ float d=length(gl_PointCoord-.5); gl_FragColor=vec4(v_c*smoothstep(.5,.1,d)*v_a*u_k,1.); }']
};

/* компилирането върви паралелно, състоянието се пита чак накрая */
var P = {}, PEND = {};
function compile(name) {
  var pr = gl.createProgram(), sh = [];
  [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].forEach(function (t, i) {
    var s = gl.createShader(t), src = SRC[name][i];
    if (i === 0 && src.indexOf('precision') < 0) src = 'precision highp float;\n' + src;
    gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(pr, s); sh.push(s);
  });
  gl.linkProgram(pr); PEND[name] = { p: pr, s: sh };
}
function build(name) {
  var pr = PEND[name].p;
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(name + ': ' + PEND[name].s.map(function (q) { return gl.getShaderInfoLog(q); }).join(' ') + gl.getProgramInfoLog(pr));
  var o = { p: pr, u: {}, a: {} }, i, inf;
  for (i = 0; i < gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS); i++) { inf = gl.getActiveUniform(pr, i); o.u[inf.name.replace('[0]', '')] = gl.getUniformLocation(pr, inf.name); }
  for (i = 0; i < gl.getProgramParameter(pr, gl.ACTIVE_ATTRIBUTES); i++) { inf = gl.getActiveAttrib(pr, i); o.a[inf.name] = gl.getAttribLocation(pr, inf.name); }
  P[name] = o;
}

/* ---------- geometry ---------- */
var V = [], parts = {};
function part(name, fn) { var a = V.length / 11; fn(); parts[name] = [a, V.length / 11 - a]; }
function vert(p, n, c, m) { V.push(p[0],p[1],p[2], n[0],n[1],n[2], c[0],c[1],c[2], m[0],m[1]); }
function tri(a, b, c, col, m) { var n = norm(cross(sub(b, a), sub(c, a))); vert(a,n,col,m); vert(b,n,col,m); vert(c,n,col,m); }
function quad(a, b, c, d, col, m) { tri(a,b,c,col,m); tri(a,c,d,col,m); }
function box(x0,y0,z0,x1,y1,z1,col,m) {
  var a=[x0,y0,z0],b=[x1,y0,z0],c=[x1,y1,z0],d=[x0,y1,z0],e=[x0,y0,z1],f=[x1,y0,z1],g=[x1,y1,z1],h=[x0,y1,z1];
  quad(a,b,c,d,col,m); quad(e,f,g,h,col,m); quad(a,b,f,e,col,m); quad(d,c,g,h,col,m); quad(a,d,h,e,col,m); quad(b,c,g,f,col,m);
}
function earclip(poly) {
  var idx = poly.map(function (_, i) { return i; }), out = [], area = 0, i;
  for (i = 0; i < poly.length; i++) { var q = poly[(i+1)%poly.length]; area += poly[i][0]*q[1]-q[0]*poly[i][1]; }
  if (area < 0) idx.reverse();
  function cr(a,b,c) { return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]); }
  var guard = 0;
  while (idx.length > 3 && guard++ < 2000) {
    for (i = 0; i < idx.length; i++) {
      var ia = idx[(i+idx.length-1)%idx.length], ib = idx[i], ic = idx[(i+1)%idx.length], a = poly[ia], b = poly[ib], c = poly[ic];
      if (cr(a,b,c) <= 1e-9) continue;
      var bad = idx.some(function (k) { if (k===ia||k===ib||k===ic) return false; var p = poly[k]; return cr(a,b,p) >= 0 && cr(b,c,p) >= 0 && cr(c,a,p) >= 0; });
      if (bad) continue;
      out.push([ia,ib,ic]); idx.splice(i,1); break;
    }
    if (i === idx.length) break;
  }
  if (idx.length === 3) out.push(idx); return out;
}
function inset(poly, d) {
  var n = poly.length, area = 0, i;
  for (i = 0; i < n; i++) { var q = poly[(i+1)%n]; area += poly[i][0]*q[1]-q[0]*poly[i][1]; }
  var s = area > 0 ? 1 : -1;
  return poly.map(function (p, i) {
    var a = poly[(i+n-1)%n], b = poly[(i+1)%n], e1 = [p[0]-a[0],p[1]-a[1]], e2 = [b[0]-p[0],b[1]-p[1]], l1 = Math.hypot(e1[0],e1[1])||1, l2 = Math.hypot(e2[0],e2[1])||1;
    var nx = -(e1[1]/l1+e2[1]/l2)*s, ny = (e1[0]/l1+e2[0]/l2)*s, l = Math.hypot(nx,ny)||1; return [p[0]+nx/l*d, p[1]+ny/l*d];
  });
}
/* тяло по страничен профил: полуширина w(x,y), фаска b, цвят на всяка страна от контура */
function loft(poly, w, b, side, edge) {
  var inn = b ? inset(poly, b) : poly, n = poly.length, i;
  function W(p, k) { return (typeof w === 'function' ? w(p[0],p[1]) : w) - k; }
  for (i = 0; i < n; i++) {
    var p = poly[i], q = poly[(i+1)%n], e = edge(i), a = W(p,b), c = W(q,b);
    quad([p[0],p[1],-a],[q[0],q[1],-c],[q[0],q[1],c],[p[0],p[1],a], e[0], e[1]);
    if (b) [1,-1].forEach(function (s) { var pi = inn[i], qi = inn[(i+1)%n]; quad([p[0],p[1],a*s],[q[0],q[1],c*s],[qi[0],qi[1],W(qi,0)*s],[pi[0],pi[1],W(pi,0)*s], side[0], side[1]); });
  }
  earclip(inn).forEach(function (t) { [1,-1].forEach(function (s) { tri.apply(null, t.map(function (k) { return [inn[k][0],inn[k][1],W(inn[k],0)*s]; }).concat([side[0], side[1]])); }); });
}
function arc(cx, cy, r, a0, a1, n) { var o = []; for (var i = 0; i <= n; i++) { var a = lerp(a0,a1,i/n); o.push([cx+Math.cos(a)*r, cy+Math.sin(a)*r]); } return o; }
function sidePoly(pts, w, off, col, m) { earclip(pts).forEach(function (t) { [1,-1].forEach(function (s) { tri.apply(null, t.map(function (k) { var p = pts[k]; return [p[0],p[1],((typeof w === 'function' ? w(p[0],p[1]) : w)+off)*s]; }).concat([col, m])); }); }); }
function cyl(cx, cy, r, z0, z1, n, col, m) {
  for (var i = 0; i < n; i++) { var a = i/n*6.2832, b = (i+1)/n*6.2832, A = [Math.cos(a),Math.sin(a)], B = [Math.cos(b),Math.sin(b)], na = [A[0],A[1],0], nb = [B[0],B[1],0];
    var p = [cx+A[0]*r,cy+A[1]*r,z0], q = [cx+B[0]*r,cy+B[1]*r,z0], s = [cx+B[0]*r,cy+B[1]*r,z1], t = [cx+A[0]*r,cy+A[1]*r,z1];
    vert(p,na,col,m); vert(q,nb,col,m); vert(s,nb,col,m); vert(p,na,col,m); vert(s,nb,col,m); vert(t,na,col,m); }
}
function wheel(r, w, rim) {
  var dark = [.016,.017,.020], M = [0,.16], k, i, g = .68;
  lathe([[r*g,-w*.80],[r*.80,-w*1.02],[r*.92,-w],[r*.985,-w*.80],[r,-w*.55],[r,w*.55],[r*.985,w*.80],[r*.92,w],[r*.80,w*1.02],[r*g,w*.80]],44,dark,M);
  for (i = 0; i < 44; i++) { var a = i/44*6.28319; [1,-1].forEach(function (s) { var c = Math.cos(a), q = Math.sin(a), c2 = Math.cos(a+.05), q2 = Math.sin(a+.05), o = r*1.002; quad([c*o,q*o,s*w*.12],[c2*o,q2*o,s*w*.12],[Math.cos(a+.10)*o*.985,Math.sin(a+.10)*o*.985,s*w*.82],[Math.cos(a+.05)*o*.985,Math.sin(a+.05)*o*.985,s*w*.82],[.004,.004,.005],[0,.02]); }); }
  [1,-1].forEach(function (s) {
    lathe([[r*g*1.01,s*w*.86],[r*g*.97,s*w*.90],[r*g*.92,s*w*.80],[r*g*.88,s*w*.30]],40,rim,[0,.7]);
    lathe([[r*g*.89,s*w*.28],[.012,s*w*.24]],30,[.012,.013,.016],DM); lathe([[r*.50,s*w*.36],[r*.14,s*w*.38]],30,[.30,.31,.33],[0,.6]);
    for (k = 0; k < 5; k++) for (i = -1; i <= 1; i += 2) { var b = k/5*6.28319, e = function (rad, off, z) { var c = Math.cos(b), q = Math.sin(b); return [c*rad-q*off,q*rad+c*off,s*w*z]; }, r0 = r*.13, r1 = r*g*.95, o0 = i*r*.055, o1 = i*r*.155, t0 = r*.045, t1 = r*.036;
      quad(e(r0,o0-t0,.74),e(r1,o1-t1,.82),e(r1,o1+t1,.82),e(r0,o0+t0,.74),rim,[0,.7]); quad(e(r0,o0-t0,.74),e(r1,o1-t1,.82),e(r1,o1-t1*1.3,.45),e(r0,o0-t0*1.3,.45),rim,[0,.5]); quad(e(r0,o0+t0,.74),e(r1,o1+t1,.82),e(r1,o1+t1*1.3,.45),e(r0,o0+t0*1.3,.45),rim,[0,.5]); }
    lathe([[r*.17,s*w*.62],[r*.16,s*w*.80],[r*.10,s*w*.86],[.001,s*w*.87]],20,rim,[0,.7]);
  });
}

var WHITE = [1,1,1], PAINT = [0,1], GLASS = [.012,.018,.035], GM = [0,.85], DARK = [.03,.034,.045], DM = [0,.15], LIME = [.62,.92,.03], CABC = [.74,.79,.86], STEEL = [.36,.40,.47];
var CW = 1.32, CR = .33;
function cabW(x, y) { return .80 - (y-.9)*.40; }
/* гладка повърхнина z/x/y = fn(u,v) с нормали от крайни разлики */
function grid(nu, nv, fn, col, m, lift) {
  var e = 1e-3, P0 = [], i, j;
  for (i = 0; i <= nu; i++) { P0.push([]); for (j = 0; j <= nv; j++) { var u = i/nu, v = j/nv, p = fn(u,v), du = sub(fn(Math.min(u+e,1),v),fn(Math.max(u-e,0),v)), dv = sub(fn(u,Math.min(v+e,1)),fn(u,Math.max(v-e,0))), n = norm(cross(du,dv)); if (lift) { var c = sub(p,[0,.55,0]); var sg = dot(n,c) < 0 ? -lift : lift; p = [p[0]+n[0]*sg,p[1]+n[1]*sg,p[2]+n[2]*sg]; } P0[i].push([p,n]); } }
  for (i = 0; i < nu; i++) for (j = 0; j < nv; j++) { var a = P0[i][j], b = P0[i+1][j], c2 = P0[i+1][j+1], d = P0[i][j+1]; [a,b,c2,a,c2,d].forEach(function (q) { vert(q[0],q[1],col,m); }); }
}
var TOPL = [[-2.1,.90],[-1.9,.945],[-1.2,.965],[.2,.965],[.98,.945],[1.5,.875],[1.85,.78],[2.03,.70],[2.2,.69]];
function yTop(x) { for (var i = 0; i < TOPL.length-2 && x > TOPL[i+1][0]; i++); var a = TOPL[i], b = TOPL[i+1], t = clamp((x-a[0])/(b[0]-a[0]),0,1); return lerp(a[1],b[1],t*t*(3-2*t)*.5+t*.5); }
function yBot(x) { var d = Math.min(Math.abs(x-CW),Math.abs(x+CW)); return d < .405 ? CR+Math.sqrt(Math.max(0,.164-d*d)) : .215+clamp((Math.abs(x)-1.75)*.18,0,.1); }
function plan(x) { var k = clamp((Math.abs(x)-1.15)/.95,0,1); return .895-.125*Math.pow(k,2.6); }
function bodyZ(x, y) { var yt = yTop(x), h = (y-.2)/.7, z = plan(x); z -= .075*Math.pow(clamp(1-h*3.2,0,1),2); z += .016*Math.exp(-Math.pow((y-.735)/.05,2)); z -= .020*Math.exp(-Math.pow((y-.52)/.12,2)); var k = clamp(1-(yt-y)/.11,0,1); z -= .085*(1-Math.sqrt(Math.max(0,1-k*k*.96)));
  [CW,-CW].forEach(function (c) { var q = Math.hypot(x-c,y-CR); z += .022*Math.exp(-Math.pow((q-.44)/.05,2)); }); return z; }
function nose(q) { return .115*(1-Math.pow(Math.abs(q),2.4)); }
function sideFn(x0, x1, y0, y1, s) { return function (u, v) { var x = lerp(x0,x1,u), a = y0 == null ? yBot(x) : y0, b = y1 == null ? yTop(x) : y1, y = lerp(a,b,v); return [x,y,s*bodyZ(x,y)]; }; }
function endFn(s, q0, q1, y0, y1) { return function (u, v) { var q = lerp(q0,q1,u), x = 2.03, y = lerp(y0,y1,v), top = s > 0 ? .70 : yTop(-2.03), w = bodyZ(s*x,Math.min(y,top)); return [s*(x+nose(q)*(.75+.35*Math.sin(Math.PI*clamp((y-.2)/.5,0,1)))-(s > 0 ? .05 : .03)*clamp((y-.55)/.2,0,1)*(1-Math.pow(Math.abs(q),6))),y,q*w]; }; }
/* плавна крива през точки */
function curve(pts) { return function (x) { var n = pts.length, i = 0; while (i < n-2 && x > pts[i+1][0]) i++; var a = pts[Math.max(i-1,0)], b = pts[i], c = pts[i+1], d = pts[Math.min(i+2,n-1)], h = c[0]-b[0], t = clamp((x-b[0])/h,0,1), m1 = (c[1]-a[1])/((c[0]-a[0])||1)*h, m2 = (d[1]-b[1])/((d[0]-b[0])||1)*h, t2 = t*t, t3 = t2*t; return (2*t3-3*t2+1)*b[1]+(t3-2*t2+t)*m1+(3*t2-2*t3)*c[1]+(t3-t2)*m2; }; }
var roofY = curve([[-2.0,.90],[-1.84,1.06],[-1.62,1.275],[-1.34,1.40],[-.85,1.462],[-.30,1.478],[.12,1.44],[.46,1.315],[.80,1.11],[1.16,.90]]);
function roofW(x) { return .815*(1-.085*Math.pow(Math.abs((x+.35)/1.6),3)); }
function cabin(u, v) {
  var x = lerp(-2.0,1.16,u), th = v*Math.PI, c = Math.cos(th), s = Math.max(Math.sin(th),0), H = Math.max(roofY(x)-.90,0), w = roofW(x), h = H*Math.pow(s,.46), q = (c < 0 ? -1 : 1)*Math.pow(Math.abs(c),.46);
  return [x+.12*(1-q*q)*Math.pow(clamp((x-.1)/1.0,0,1),1.2)-.05*(1-q*q)*clamp((-x-1.3)/.6,0,1), .90+h+.012*(1-q*q)*clamp(H*3,0,1), q*w*(1-.40*h)];
}
function cabinPatch(xa0, xa1, xb0, xb1, v0, v1) { return function (u, v) { var x = lerp(lerp(xa0,xb0,v),lerp(xa1,xb1,v),u); return cabin((x+2.0)/3.16, lerp(v0,v1,v)); }; }
/* ротационно тяло по профил [радиус, z] */
function lathe(prof, n, col, m) {
  for (var k = 0; k < prof.length-1; k++) { var nr = function (j) { var a = prof[Math.max(j-1,0)], b = prof[Math.min(j+1,prof.length-1)], t = [b[0]-a[0],b[1]-a[1]], l = Math.hypot(t[0],t[1])||1; return [t[1]/l,-t[0]/l]; }, n0 = nr(k), n1 = nr(k+1);
    for (var i = 0; i < n; i++) { var a = i/n*6.28319, b = (i+1)/n*6.28319, f = function (p, q, g) { vert([Math.cos(g)*p[0],Math.sin(g)*p[0],p[1]],[Math.cos(g)*q[0],Math.sin(g)*q[0],q[1]],col,m); }, p = prof[k], r = prof[k+1]; f(p,n0,a); f(p,n0,b); f(r,n1,b); f(p,n0,a); f(r,n1,b); f(r,n1,a); } }
}
/* кабина на камиона: заоблен обем, s е разстояние по обиколката от средата отпред */
var cabX = curve([[.30,7.58],[.62,7.69],[1.22,7.66],[1.46,7.55],[1.9,7.33],[2.32,7.10],[2.52,6.99]]);
function cabZ(y) { return 1.10-clamp(y-1.35,0,1.2)*.085; }
function cabRound(y) { var k = clamp((y-2.32)/.20,0,1); return .20*(1-Math.sqrt(Math.max(0,1-k*k*.985))); }
function cabP(s, y) {
  var R = .19, d = cabRound(y), w = cabZ(y)-d, X = cabX(y)-d, hw = w-R, a = Math.abs(s), g = s < 0 ? -1 : 1, x, z;
  if (a < hw) { x = X; z = a; } else if (a < hw+R*1.5708) { var t = (a-hw)/R; x = X-R+Math.cos(t)*R; z = hw+Math.sin(t)*R; } else { x = X-R-(a-hw-R*1.5708); z = w; }
  return [Math.max(x,5.42+d)-.11*Math.pow(z/w,2)*clamp((x-6.6)/1.0,0,1), y, z*g];
}
function cabPatch(s0, s1, y0, y1) { return function (u, v) { return cabP(lerp(s0,s1,u),lerp(y0,y1,v)); }; }
function cabLow(x) { var d = Math.abs(x-6.72); return d < .555 ? .43+Math.sqrt(.308-d*d) : x < 6.2 ? .60 : .34; }
/* снежен вал край пътя */
function jn(x, y) { var i = Math.floor(x), j = Math.floor(y), f = x-i, g = y-j, h = function (a, b) { return rnd(a*1.37+b*57.31); }; f = f*f*(3-2*f); g = g*g*(3-2*g); return lerp(lerp(h(i,j),h(i+1,j),f),lerp(h(i,j+1),h(i+1,j+1),f),g); }
function bermH(x, k) { var e = Math.sin(Math.PI*clamp(k*1.9,0,1)*.5)*(1-ease(clamp((k-.42)/.58,0,1))*.82); return e*(.15+.15*jn(x*.35,k*2)+.09*jn(x*1.3,k*6+9)+.05*jn(x*3.7,k*15+3))-.03*(1-clamp(k*12,0,1))-.04*clamp((k-.93)/.07,0,1); }
var meshDone = false;
function buildMeshes() {
  var jobs = [], job = function (name, fn) { jobs.push(function () { part(name, fn); }); };
  job('car', function () {
    [1,-1].forEach(function (s) { grid(110,12,sideFn(-2.03,2.03,null,null,s),WHITE,PAINT); });
    grid(56,12,function (u, v) { var q = v*2-1, xf = 1.985+nose(q)*.75, xr = -2.005-nose(q)*.75, x = lerp(xr,xf,u), cx = clamp(x,-2.03,2.03); return [x,yTop(cx)+.035*(1-q*q)*Math.sin(Math.PI*u),q*bodyZ(cx,yTop(cx))]; },WHITE,PAINT);
    grid(20,10,endFn(1,-1,1,.235,.70),WHITE,PAINT); grid(20,10,endFn(-1,-1,1,.265,yTop(-2.03)),WHITE,PAINT);
    box(-1.86,.225,-.66,1.88,.34,.66,DARK,DM);
    [CW,-CW].forEach(function (x) { cyl(x,CR,.402,-.80,.80,20,[.008,.009,.012],DM); });
    grid(64,44,cabin,WHITE,PAINT);
    /* предно, задно и странични стъкла, уплътнения */
    var RUB = [.010,.011,.014];
    grid(24,26,cabinPatch(.17,1.10,.17,1.10,.262,.738),RUB,DM,.003); grid(24,26,cabinPatch(.205,1.075,.205,1.075,.272,.728),GLASS,GM,.007);
    grid(14,22,cabinPatch(-1.90,-1.45,-1.90,-1.45,.275,.725),RUB,DM,.003); grid(14,22,cabinPatch(-1.88,-1.475,-1.88,-1.475,.287,.713),GLASS,GM,.007);
    [0,1].forEach(function (k) { var f = function (a, b, c, d, v0, v1) { return cabinPatch(a,b,c,d,k ? 1-v0 : v0,k ? 1-v1 : v1); };
      grid(44,9,f(-1.66,.97,-1.36,.40,.0015,.205),RUB,DM,.004);
      grid(20,8,f(-.36,.88,-.33,.34,.004,.188),GLASS,GM,.009); grid(16,8,f(-1.22,-.45,-1.16,-.42,.004,.188),GLASS,GM,.009); grid(5,8,f(-1.56,-1.29,-1.31,-1.23,.004,.188),GLASS,GM,.009); });
    grid(40,1,function (u, v) { return cabin(lerp(.16,.93,u),lerp(.0005,.0035,v)); },STEEL,[0,.8],.012); grid(40,1,function (u, v) { return cabin(lerp(.16,.93,u),1-lerp(.0005,.0035,v)); },STEEL,[0,.8],.012);
    /* антена */
    box(-1.30,1.40,-.012,-1.22,1.475,.012,DARK,[0,.4]);
    /* врати, дръжки, прагове, огледала */
    [1,-1].forEach(function (s) {
      [.83,-.35,-1.02].forEach(function (x, i) { grid(1,8,sideFn(x,x+.014,i === 2 ? .74 : .27,.945,s),[.008,.01,.016],DM,.003); });
      grid(8,1,sideFn(.78,.60,.815,.835,s),STEEL,[0,.8],.012); grid(8,1,sideFn(-.40,-.58,.815,.835,s),STEEL,[0,.8],.012);
      grid(24,2,sideFn(-.90,.90,.215,.275,s),DARK,DM,.006);
      grid(14,12,function (u, v) { var a = u*6.28319, b = v*3.14159, q = Math.pow(Math.sin(b),.7); return [.80+Math.cos(a)*q*.085,1.02+Math.sin(a)*q*.066,s*(.935-Math.cos(b)*.115)]; },WHITE,PAINT); grid(1,1,function (u, v) { return [.722,.975+v*.09,s*(.85+u*.17)]; },GLASS,GM); box(.78,.94,s*.76,.84,.985,s*.88,DARK,DM);
      /* фарове и мигачи */
      grid(14,5,endFn(1,s*.50,s*1,.585,.668),[.05,.06,.075],[2,.9],.020); grid(12,5,sideFn(2.05,1.74,.60,.688,s),[.05,.06,.075],[2,.9],.018);
      [.60,.76].forEach(function (q) { grid(12,3,function (u, v) { var a = u*6.28319, r = v*.030, P0 = endFn(1,s*q,s*q,.625,.625)(0,0); return [P0[0]+.030-v*v*.008,P0[1]+Math.sin(a)*r,P0[2]+Math.cos(a)*r]; },[.55,.60,.68],[2,.9]); grid(14,1,function (u, v) { var a = u*6.28319, r = .030+v*.007, P0 = endFn(1,s*q,s*q,.625,.625)(0,0); return [P0[0]+.024,P0[1]+Math.sin(a)*r,P0[2]+Math.cos(a)*r]; },STEEL,[0,.8]); });
      grid(10,1,endFn(1,s*.50,s*1,.560,.583),[.20,.07,.01],[1,.4],.022); grid(8,1,sideFn(2.05,1.74,.578,.60,s),[.20,.07,.01],[1,.4],.020);
      grid(10,3,endFn(-1,s*.42,s*1,.76,.85),[.16,.004,.008],[3,.9],.018); grid(8,3,sideFn(-2.05,-1.76,.76,.85,s),[.16,.004,.008],[3,.9],.016);
      grid(10,1,endFn(-1,s*.42,s*1,.73,.757),[.20,.07,.01],[1,.4],.020); grid(8,1,sideFn(-2.05,-1.76,.73,.757,s),[.20,.07,.01],[1,.4],.018);
      grid(6,2,endFn(1,s*.66,s*.92,.30,.40),[.02,.022,.03],DM,.005);
    });
    grid(16,3,endFn(1,-.52,.52,.30,.46),[.014,.016,.022],[0,.25],.005); grid(16,1,endFn(1,-.46,.46,.545,.56),[.02,.024,.03],[0,.4],.005);
    [.325,.355,.43].forEach(function (y) { grid(16,1,endFn(1,-.50,.50,y,y+.010),[.10,.11,.13],[0,.6],.010); }); grid(16,1,endFn(1,-.47,.47,.558,.568),STEEL,[0,.8],.008); grid(20,1,endFn(1,-.9,.9,.245,.275),DARK,DM,.012);
    quad([2.166,.475,-.26],[2.166,.475,.26],[2.172,.375,.26],[2.172,.375,-.26],[.66,.69,.73],DM);
    quad([-2.168,.60,-.26],[-2.168,.60,.26],[-2.168,.50,.26],[-2.168,.50,-.26],[.66,.69,.73],DM);
    grid(12,2,endFn(-1,-.9,.9,.27,.36),[.014,.016,.022],DM,.005);
  });
  job('bay', function () {
    /* двигателно отделение и акумулатор, виждат се при отворен капак */
    grid(12,8,function (u, v) { var x = lerp(1.04,1.90,u), q = v*2-1; return [x,yTop(x)+.05,q*lerp(.66,.60,u)]; },[.016,.018,.025],DM);
    box(1.18,.86,.16,1.46,1.02,.50,[.03,.035,.05],[0,.3]); box(1.22,1.02,.20,1.28,1.06,.26,[.5,.02,.02],[7,.2]); box(1.22,1.02,.40,1.28,1.06,.46,[.3,.32,.36],[0,.5]);
    box(1.15,.84,-.45,1.62,.97,.02,[.10,.11,.13],[0,.5]);
  });
  job('hood', function () { var a=[0,0,-.70],b=[0,0,.70],c=[.92,-.16,.62],d=[.92,-.16,-.62]; quad(a,b,c,d,WHITE,PAINT); quad([0,-.03,-.70],[0,-.03,.70],[.92,-.19,.62],[.92,-.19,-.62],[.05,.055,.07],DM); quad(d,c,[.92,-.19,.62],[.92,-.19,-.62],WHITE,PAINT); quad(a,d,[.92,-.19,-.62],[0,-.03,-.70],WHITE,PAINT); quad(b,c,[.92,-.19,.62],[0,-.03,.70],WHITE,PAINT); });
  job('ev', function () { grid(16,1,endFn(1,-.5,.5,.615,.635),[0,0,0],[6,0],.010); [1,-1].forEach(function (s) { grid(16,1,sideFn(-.88,.88,.285,.305,s),[0,0,0],[6,0],.010); }); });
  job('wheel', function () { wheel(CR,.105,[.42,.45,.50]); });
  job('twheel', function () { wheel(.43,.15,[.62,.65,.70]); });
  job('truck', function () {
    box(.2,.56,-.42,7.1,.78,.42,DARK,DM); box(.05,.50,-1.05,.2,.66,1.05,[.5,.03,.03],[0,.3]);
    /* кабина */
    var CP = [0,.55], cw = function (x, y) { return cabZ(y); }, RB = [.010,.011,.014];
    [1,-1].forEach(function (g) { grid(60,34,function (u, v) { var s = u*3.18*g, b = cabP(s,.9), lo = Math.abs(s) > 1.15 ? cabLow(b[0]) : .34; return cabP(s,lerp(lo,2.52,v)); },CABC,CP); });
    grid(16,16,function (u, v) { var X = cabX(2.52)-.19, w = cabZ(2.52)-.19, q = v*2-1, x = lerp(5.60,X,u); return [x-.11*q*q*clamp((x-6.6)/1.0,0,1),2.515+.03*(1-q*q)*Math.sin(Math.PI*u),q*w]; },CABC,CP);
    quad([5.425,.62,-1.08],[5.425,.62,1.08],[5.425,2.40,1.0],[5.425,2.40,-1.0],CABC,[0,.4]);
    cyl(6.72,.43,.55,-.8,.8,24,[.01,.011,.015],DM);
    grid(30,10,cabPatch(-1.06,1.06,1.47,2.34),RB,DM,.004); grid(30,10,cabPatch(-1.02,1.02,1.505,2.30),GLASS,GM,.010);
    [1,-1].forEach(function (g) { var sw = function (x0, dx, y0, y1) { return function (u, v) { var y = lerp(y0,y1,v), x1 = cabX(y)-dx; return [lerp(x0,x1,u),y,g*cabZ(y)]; }; };
      grid(12,8,sw(5.93,.30,1.46,2.24),RB,DM,.004); grid(12,8,sw(5.97,.34,1.50,2.20),GLASS,GM,.010);
      grid(20,2,sw(5.43,.24,1.365,1.415),LIME,[0,.35],.005); grid(1,10,function (u, v) { var y = lerp(1.0,2.28,v); return [5.86+u*.014,y,g*cabZ(y)]; },RB,DM,.006); grid(1,10,function (u, v) { var y = lerp(1.0,1.46,v); return [7.14+u*.014,y,g*cabZ(y)]; },RB,DM,.006);
      grid(6,1,function (u, v) { return [6.02+u*.2,1.425+v*.025,g*cabZ(1.4)]; },RB,[0,.4],.02);
      /* фар, мигач, калник */
      grid(12,5,cabPatch(g*.62,g*1.10,.62,.82),[.02,.022,.028],GM,.006); grid(8,4,cabPatch(g*.66,g*.88,.65,.79),[.2,.22,.26],[2,.8],.012); grid(8,2,cabPatch(g*.92,g*1.08,.66,.72),[.16,.06,.01],[4,.4],.012);
      grid(22,3,function (u, v) { var a = lerp(-.12,3.05,u), q = .555+v*.055; return [6.72+Math.cos(a)*q,.43+Math.sin(a)*q,g*(1.105+.02*Math.sin(v*3.14))]; },DARK,[0,.25]);
      grid(12,10,function (u, v) { var a = u*6.28319, b = v*3.14159, q = Math.pow(Math.sin(b),.4); return [7.12+Math.cos(a)*q*.07,1.80-Math.cos(b)*.27,g*(1.27+Math.sin(a)*q*.11)]; },DARK,[0,.3]); box(7.09,1.95,g*1.0,7.12,1.98,g*1.2,DARK,DM); box(7.09,1.62,g*1.0,7.12,1.65,g*1.2,DARK,DM);
      box(5.0,.60,g*.80,5.36,.92,g*1.06,STEEL,[0,.5]);
      quad([.04,.64,g*.62],[.04,.64,g*1.0],[.04,.54,g*1.0],[.04,.54,g*.62],[.25,.004,.01],[3,.4]);
      box(2.75,.46,g*.66,4.85,.88,g*1.06,[.08,.12,.30],[0,.5]);
      grid(20,3,function (u, v) { var a = lerp(-.1,3.24,u); return [1.75+Math.cos(a)*.52,.43+Math.sin(a)*.52,g*lerp(.70,1.06,v)]; },[.02,.022,.03],DM);
    });
    grid(26,4,cabPatch(-1.22,1.22,.35,.55),[.05,.055,.065],[0,.3],.012); grid(20,4,cabPatch(-.56,.56,.60,.82),RB,[0,.3],.006);
    [.90,.97,1.04,1.11].forEach(function (y) { grid(20,1,cabPatch(-.74,.74,y,y+.032),RB,[0,.3],.006); }); grid(24,1,cabPatch(-.98,.98,1.215,1.26),LIME,[0,.4],.006);
    [.45,-.35].forEach(function (z) { grid(1,8,function (u, v) { var p = cabP(z-.05-v*.55,1.48+v*.30); return [p[0]+.02,p[1]+u*.018,p[2]]; },RB,DM); });
    /* предпазна рамка зад кабината + работна лампа + лебедка */
    [1,-1].forEach(function (s) { box(5.22,.95,s*1.02,5.32,2.12,s*1.10,STEEL,[0,.5]); }); box(5.22,2.04,-1.08,5.32,2.12,1.08,STEEL,[0,.5]); box(5.22,1.5,-1.08,5.30,1.56,1.08,STEEL,[0,.5]);
    [.55,-.55].forEach(function (z) { box(5.16,2.0,z-.12,5.22,2.11,z+.12,[.5,.55,.6],[5,.4]); });
    box(4.98,1.02,-.28,5.2,1.28,.28,DARK,[0,.3]);
    /* светлинен блок */
    box(6.05,2.50,-.86,6.40,2.56,.86,DARK,[0,.3]); [1,-1].forEach(function (s) { box(6.08,2.56,s*.38,6.37,2.69,s*.84,[.30,.11,.01],[4,.6]); });
  });
  job('bed', function () {
    box(0,0,-1.12,5.15,.09,1.12,[.17,.19,.23],[0,.45]);
    for (var i = 0; i < 12; i++) box(.2+i*.41,.09,-.98,.25+i*.41,.102,.98,[.30,.33,.38],[0,.5]);
    [1,-1].forEach(function (s) { box(0,.02,s*1.06,5.15,.20,s*1.14,[.52,.56,.62],[0,.5]);
      for (var i = 0; i < 12; i++) { var x = .04+i*.43, z = s*1.146; quad([x,.03,z],[x+.2,.03,z],[x+.34,.19,z],[x+.14,.19,z], i%2 ? [.82,.86,.9] : LIME, [0,.3]); } });
    quad([0,.09,-1.1],[0,.09,1.1],[-.28,0,1.1],[-.28,0,-1.1],[.22,.24,.28],[0,.4]);
  });
  job('can', function () { loft([[-.17,0],[-.17,.36],[-.08,.44],[.17,.44],[.17,0]], .085, .02, [[.60,.04,.03],[0,.4]], function () { return [[.60,.04,.03],[0,.4]]; }); box(-.06,.44,-.02,.12,.49,.02,[.45,.03,.02],[0,.3]); box(-.17,.40,-.03,-.09,.50,.03,[.04,.04,.05],DM); });
  job('spare', function () { wheel(CR,.105,[.42,.45,.50]); });
  job('triangle', function () { var o = [[-.24,0],[.24,0],[0,.42]], k = [[-.13,.065],[.13,.065],[0,.29]]; for (var i = 0; i < 3; i++) { var a = o[i], b = o[(i+1)%3], c = k[(i+1)%3], d = k[i]; quad([0,a[1],a[0]],[0,b[1],b[0]],[0,c[1],c[0]],[0,d[1],d[0]],[.85,.03,.04],[7,.3]); } box(-.1,0,-.2,.1,.02,.2,DARK,DM); });
  job('signpost', function () { box(-.04,0,-1.0,.04,1.75,-.92,STEEL,[0,.4]); box(-.04,0,.92,.04,1.75,1.0,STEEL,[0,.4]); box(-.03,1.50,-1.42,.02,3.02,1.42,[.5,.53,.58],[0,.3]); });
  job('cable', function () { box(0,-.008,-.008,1,.008,.008,[.5,.53,.58],[0,.4]); });
  job('env', function () {
    var i, x;
    box(-260,.52,-10.75,260,.80,-10.68,[.38,.42,.50],[0,.4]); box(-260,.62,-10.66,260,.69,-10.65,[.5,.55,.64],[0,.6]);
    for (i = -40; i < 40; i++) { x = i*6; box(x,0,-10.82,x+.1,.74,-10.74,[.25,.27,.32],DM); if (i%2 === 0) quad([x,.70,-10.63],[x+.16,.70,-10.63],[x+.16,.60,-10.63],[x,.60,-10.63],[.9,.95,1],[7,.3]); }
    for (i = -10; i < 10; i++) { x = i*25+16; if (x > -14 && x < 42) continue; box(x,0,2.5,x+.05,1.0,2.62,[.75,.78,.82],DM); quad([x-.004,.95,2.51],[x-.004,.95,2.61],[x-.004,.78,2.61],[x-.004,.78,2.51],[.6,.03,.03],[7,.3]); }
  });
  job('berm', function () {
    var SNW = [.64,.69,.77], SM = [0,-.5];
    grid(330,9,function (u, v) { var X = lerp(-62,112,u); return [X,bermH(X,v),2.05+.35*jn(X*.5,1)+v*5.2]; },SNW,SM);
    grid(260,7,function (u, v) { var X = lerp(-90,150,u); return [X,bermH(X+300,v)*1.35,-10.05-.3*jn(X*.5,5)-v*4.6]; },SNW,SM);
  });
  return jobs;
}

/* ---------- textures: надписите по камиона и пътната табела ---------- */
var TXV = [], txParts = {}, tex = {};
function tq(a, b, c, d, n, uv) { [[a,0,1],[b,1,1],[c,1,0],[a,0,1],[c,1,0],[d,0,0]].forEach(function (q) { TXV.push(q[0][0],q[0][1],q[0][2], lerp(uv[0],uv[2],q[1]), lerp(uv[1],uv[3],q[2]), n[0],n[1],n[2]); }); }
function txPart(name, fn) { var a = TXV.length/8; fn(); txParts[name] = [a, TXV.length/8-a]; }
function buildTex() {
  txPart('livery', function () {
    /* кутия под платформата, двете страни */
    tq([2.80,.48,1.075],[4.80,.48,1.075],[4.80,.86,1.075],[2.80,.86,1.075],[0,0,1],[0,0,1,.25]);
    tq([4.80,.48,-1.075],[2.80,.48,-1.075],[2.80,.86,-1.075],[4.80,.86,-1.075],[0,0,-1],[0,0,1,.25]);
    /* врата */
    tq([5.93,1.06,1.118],[6.91,1.06,1.118],[6.91,1.35,1.118],[5.93,1.35,1.118],[0,0,1],[0,.25,1,.55]);
    tq([6.91,1.06,-1.118],[5.93,1.06,-1.118],[5.93,1.35,-1.118],[6.91,1.35,-1.118],[0,0,-1],[0,.25,1,.55]);
  });
  txPart('roof', function () { tq([6.62,2.52,.80],[6.62,2.52,-.80],[6.60,2.80,-.80],[6.60,2.80,.80],[1,0,0],[0,.56,1,.80]); tq([6.58,2.52,-.80],[6.58,2.52,.80],[6.58,2.80,.80],[6.58,2.80,-.80],[-1,0,0],[0,.56,1,.80]); });
  txPart('trees', function () {
    for (var i = 0; i < 250; i++) { var left = i%5 < 3, x = -165+rnd(i)*370, z = left ? -15.5-Math.pow(rnd(i+50),1.3)*52 : 17+rnd(i+90)*38; if (!left && x > -40 && x < 40) z += 22; var h = 4.2+rnd(i+7)*6.8, r = h*(.25+.05*rnd(i+31)), c = i%4/4, a = rnd(i+3)*3.14; for (var k = 0; k < 2; k++, a += 1.5708) { var dx = Math.cos(a)*r, dz = Math.sin(a)*r; tq([x-dx,-.15,z-dz],[x+dx,-.15,z+dz],[x+dx,h,z+dz],[x-dx,h,z-dz],norm([-dz*.6,.5*r,dx*.6]),[c+.004,0,c+.246,1]); } }
  });
  txPart('sign', function () { tq([.03,1.52,1.40],[.03,1.52,-1.40],[.03,3.0,-1.40],[.03,3.0,1.40],[1,0,0],[0,0,1,1]); });
}
var FONT = 'Tektur, Onest, Arial, sans-serif';
function mkTex(key, w, h, draw) {
  var c = document.createElement('canvas'); c.width = w; c.height = h; var x = c.getContext('2d'); c.lang = 'bg'; draw(x, w, h);
  if (!tex[key]) tex[key] = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex[key]); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}
function fit(x, txt, size, max) { do { x.font = '500 ' + size + 'px ' + FONT; size -= 2; } while (x.measureText(txt).width > max && size > 12); }
function drawLivery() {
  mkTex('livery', 1024, 1024, function (x) {
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = '#10255f'; x.fillRect(0,0,1024,256); x.fillStyle = '#fff'; fit(x,'088 912 2121',190,960); x.fillText('088 912 2121',512,138);
    x.fillStyle = '#122a6b'; fit(x,'ОКей Евротранс',150,980); x.fillText('ОКей Евротранс',512,256+160);
    x.fillStyle = '#f4f8ff'; x.fillRect(0,574,1024,245); x.fillStyle = '#122a6b'; fit(x,'Пътна помощ',190,940); x.fillText('Пътна помощ',512,704);
  });
}
function drawTrees() {
  var K = coarse ? 1 : 2;
  mkTex('trees', 1024*K, 512*K, function (x, w, h) {
    var q = 11, R = function () { q = q*16807%2147483647; return q/2147483647; }, tw = w/4; x.lineCap = 'round';
    for (var t = 0; t < 4; t++) { var cx = tw*(t+.5), top = h*.02, bot = h*.955, n = 64+t*5; x.save(); x.beginPath(); x.rect(tw*t+2,0,tw-4,h); x.clip();
      x.strokeStyle = '#1d1712'; x.lineWidth = w*.0045; x.beginPath(); x.moveTo(cx,h*.1); x.lineTo(cx,h); x.stroke();
      for (var i = n; i >= 0; i--) { var f = i/n, y = lerp(top,bot,Math.pow(f,.94)), len = (tw*.455)*Math.pow(f,.92)*(.70+.38*R())+.8*K;
        for (var b = 0; b < 9; b++) { var sd = b%2 ? 1 : -1, L = len*(b < 4 ? 1 : R()), dr = (.22+.30*R())*L+h*.004, shade = 18+R()*26;
          for (var j = 0; j < 16; j++) { var g = j/16, px = cx+sd*L*g, py = y+dr*g*g*(1.25-.35*g), nl = (1-g*.55)*h*.020*(.6+.8*R())*Math.min(1,.22+f*3.2);
            x.strokeStyle = 'rgb('+[shade*.80,shade*1.35,shade*1.12].map(Math.round)+')'; x.lineWidth = h*.0030; x.beginPath(); x.moveTo(px,py); x.lineTo(px+sd*nl*.65,py+nl*(.5+.7*R())); x.moveTo(px,py); x.lineTo(px+sd*nl*1.0,py+nl*.12); x.stroke(); }
          if (R() < .72) { var g0 = .12+R()*.35, g1 = Math.min(1,g0+.25+R()*.5); x.lineWidth = h*(.0035+.0050*R()); var sv = 168+R()*60; x.strokeStyle = 'rgba('+[sv*.90,sv*.95,sv].map(Math.round)+','+(.65+.3*R())+')'; x.beginPath(); for (j = 0; j <= 6; j++) { var gg = lerp(g0,g1,j/6), X = cx+sd*L*gg, Y = y+dr*gg*gg*(1.25-.35*gg)-h*.003; if (j) x.lineTo(X,Y); else x.moveTo(X,Y); } x.stroke(); } } }
      x.restore(); }
  });
}
var place = 'София';
function drawSign() {
  mkTex('sign', 1024, 512, function (x, w, h) {
    x.fillStyle = '#fff'; x.beginPath(); x.roundRect ? x.roundRect(0,0,w,h,44) : x.rect(0,0,w,h); x.fill();
    x.fillStyle = '#1443c8'; x.beginPath(); x.roundRect ? x.roundRect(16,16,w-32,h-32,32) : x.rect(16,16,w-32,h-32); x.fill();
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    var l = place.split('\n'), s = l.length > 1 ? 170 : 230;
    l.forEach(function (t, i) { fit(x,t,s,880); x.fillText(t,w/2,h/2+(i-(l.length-1)/2)*200+8); });
  });
}

/* ---------- buffers ---------- */
var B = {};
function buf(d) { var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.STATIC_DRAW); return b; }
var SNOW = coarse ? 700 : 1500;
function buildBuffers() {
  B.mesh = buf(V); B.tex = buf(TXV); B.quad = buf([-1,-1,1,-1,-1,1,1,1]);
  var s = [], i; for (i = 0; i < SNOW*4; i++) s.push(Math.random()); B.snow = buf(s);
  var c = [], n = 28, len = 17, r0 = .10, r1 = 2.5;
  for (i = 0; i < n; i++) { var a = i/n*6.2832, b = (i+1)/n*6.2832, f = function (t, g) { var r = lerp(r0,r1,t); c.push(len*t, Math.sin(g)*r*.62, Math.cos(g)*r, 0, Math.sin(g), Math.cos(g), t); }; f(0,a); f(1,a); f(1,b); f(0,a); f(1,b); f(0,b); }
  B.beam = buf(c); B.beamN = c.length/7;
}
function bind(prog, b, stride, list) {
  gl.bindBuffer(gl.ARRAY_BUFFER, b);
  for (var i = 0; i < 6; i++) gl.disableVertexAttribArray(i);
  list.forEach(function (q) { var l = prog.a[q[0]]; if (l == null || l < 0) return; gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, q[1], gl.FLOAT, false, stride*4, q[2]*4); });
}

/* ---------- състояние ---------- */
var S0 = { dt: .016, mode: 'ride', p: 0, pT: 0, view: 'tow', time: 0, ready: false, shift: 0 };
var TAIL = 6.2, BEDH = .95, SL = 3.6, PIV = .35;
/* камери: [p, позиция, цел, вертикален ъгъл] */
var CAM_L = [
  [0.00, [7.6,1.30,2.75], [-4,1.15,-1.25], 36], [0.24, [7.2,1.5,3.3], [-4,1.15,-1.4], 37], [0.33, [8.8,2.0,9.5], [0,1.2,-2], 40], [0.385, [11,2.5,20], [15.5,1.5,-.8], 42], [0.45, [2.6,2.2,14.5], [6.2,1.3,0], 38],
  [0.50, [-1.5,1.9,12.2], [5.0,1.2,0], 38], [0.62, [-3.2,2.2,10.8], [5.4,1.2,0], 38], [0.74, [2.8,1.7,12.4], [8.6,1.5,0], 38], [0.83, [9,1.6,12.4], [10.6,1.5,0], 38], [0.92, [15,2.2,9], [34,2.2,0], 42], [1.00, [22,3.4,6.5], [70,5.0,-3], 44]];
var CAM_P = [
  [0.00, [8.5,1.75,2.15], [-4,1.0,-1.1], 48], [0.24, [8.0,1.9,2.5], [-4,1.1,-1.0], 47], [0.30, [8.8,2.2,3.6], [-2,1.0,-1.8], 50], [0.335, [2.5,4.4,9.5], [2.8,.5,-2], 58], [0.37, [-8.6,3.7,7.2], [17,.3,-.6], 54], [0.45, [-8.4,3.2,6.6], [8.6,.8,-.2], 53],
  [0.50, [-7.2,2.9,6.2], [6,1.0,-.2], 52], [0.62, [-7.6,3.2,6.0], [6,1.1,-.2], 50], [0.74, [-2.8,3.0,7.4], [9.4,1.1,-.2], 52], [0.83, [-.6,2.9,10.2], [10.6,1.2,0], 55], [0.92, [9,3.2,7.4], [27,1.8,-.6], 54], [1.00, [20,3.8,4.6], [70,6.0,-3], 56]];
/* изгледи в калкулатора: позиция, цел, табела [x,z,ъгъл] */
var LAB = {
  tow:     { c: [-2.2,2.5,10.6], t: [8.0,1.35,0], s: [12.6,-12.8] },
  ev:      { c: [17.6,2.3,8.2], t: [9.0,1.35,0], s: [.8,-12.8] },
  flat:    { c: [4.3,1.05,3.7], t: [.75,.62,.25], s: [-9.2,-12.8] },
  battery: { c: [5.0,2.15,2.7], t: [.9,1.32,-.05], s: [-13.2,-12.8] },
  fuel:    { c: [-4.9,1.45,3.5], t: [-.9,.72,.2], s: [10.5,-12.8] },
  ditch:   { c: [5.4,1.7,9.0], t: [.2,.75,1.4], s: [-5.5,-12.8] }
};
var labCam = null;
function camAt(k, p) { for (var i = 0; i < k.length-2 && p > k[i+1][0]; i++); var a = k[i], b = k[i+1], t = ease(seg(p,a[0],b[0])); return { c: lerp3(a[1],b[1],t), t: lerp3(a[2],b[2],t), f: lerp(a[3],b[3],t) }; }

function bedMatrix(tx, tz, yaw, k) {
  var slide = SL*ease(seg(k,0,.5)), tilt = Math.asin((BEDH+.02)/(SL-PIV+.28))*ease(seg(k,.42,1));
  var M = mul(T(tx,0,tz), RY(yaw));
  return { m: mul(M, mul(T(PIV,BEDH,0), mul(RZ(tilt), T(-slide-PIV+.0,0,0)))), tilt: tilt };
}
function pose(st) {
  var p = st.p, o = { carPitch: 0, carRoll: 0, carY: 0, carX: 0, carZ: 0, spin: 0, cable: 0, hood: 0, flat: 0 };
  if (st.mode === 'lab') {
    var v = st.view; o.tx = TAIL; o.tz = 0; o.yaw = 0; o.bed = 0; o.day = .22; o.hz = 1; o.wk = .55; o.hl = .9; o.bc = .5; o.snow = .8; o.brake = .6; o.travel = 0;
    if (v === 'tow' || v === 'ev') { o.onBed = true; o.wk = 1; o.hz = v === 'ev' ? 0 : .6; }
    if (v === 'flat') o.flat = 1; if (v === 'battery') { o.hood = 1; o.hz = 0; o.wk = .9; }
    if (v === 'ditch') { o.carZ = 2.5; o.carRoll = .26; o.carPitch = -.07; o.carY = -.16; }
    if (v !== 'tow' && v !== 'ev') { o.tx = 8.6; }
    return o;
  }
  var a = seg(p,.02,.27), b = seg(p,.27,.40), c = seg(p,.40,.475), d = seg(p,.83,1);
  var x = -120 + 106*(1-Math.pow(1-a,1.7)); if (b > 0) x = lerp(-14,15,1-Math.pow(1-b,1.8)); if (c > 0) x = lerp(15,TAIL,ease(c)); if (d > 0) x = TAIL+Math.pow(d,1.9)*58;
  var mz = function (q) { return lerp(-3.7,0,ease(seg(q,4.2,13.2))); };
  o.tx = x; o.tz = b > 0 ? mz(Math.max(x, c > 0 ? 15 : -99)) : -3.7; o.yaw = (b > 0 && c <= 0) ? -Math.atan2(mz(x+1.2)-mz(x-1.2),2.4) : 0; if (d > 0) { o.tz = -3.7*ease(seg(d,.35,.9)); o.yaw = .10*Math.sin(Math.PI*seg(d,.35,.9)); }
  o.travel = x; o.bed = p < .65 ? seg(p,.48,.565) : 1-seg(p,.735,.815);
  o.day = ease(seg(p,.66,1)); o.hz = 1-seg(p,.74,.78); o.wk = seg(p,.45,.5)*(1-seg(p,.80,.84)); o.hl = (p < .02 ? .5+p*25 : 1)*(1-.7*o.day); o.bc = seg(p,.1,.2)*(1-seg(p,.9,1)); o.snow = 1-seg(p,.72,.95); o.brake = (c > 0 && d <= 0) ? 1 : .35;
  o.winch = seg(p,.565,.735); o.onBed = p >= .735; return o;
}

/* ---------- рисуване ---------- */
var W = 0, H = 0, scale = 1, aspect = 1, vp, common;
function setCommon(pr) {
  gl.useProgram(pr.p); var u = pr.u, k;
  for (k in common) { if (u[k] == null) continue; var v = common[k]; if (typeof v === 'number') gl.uniform1f(u[k], v); else if (v.length === 2) gl.uniform2fv(u[k], v); else if (v.length === 3) gl.uniform3fv(u[k], v); else if (v.length === 4) gl.uniform4fv(u[k], v); else gl.uniformMatrix4fv(u[k], false, v); }
}
function render() {
  var st = S0, o = pose(st), t = st.time, land = aspect > 1, cam;
  if (st.mode === 'lab') {
    var L = LAB[st.view], zoom = aspect < .95 ? 1.28 : aspect > 1.7 ? .92 : 1, goal = { c: lerp3(L.t, L.c, zoom), t: L.t, f: 38 };
    if (!labCam || still) labCam = goal; else { var k = 1-Math.exp(-st.dt*3.4); labCam = { c: lerp3(labCam.c,goal.c,k), t: lerp3(labCam.t,goal.t,k), f: 38 }; } cam = labCam;
  } else cam = camAt(land ? CAM_L : CAM_P, st.p);
  var sway = still ? 0 : 1, eye = [cam.c[0]+Math.sin(t*.31)*.05*sway, cam.c[1]+Math.sin(t*.43)*.03*sway, cam.c[2]+Math.cos(t*.27)*.05*sway];
  var fw = norm(sub(cam.t, eye)), rt = norm(cross(fw,[0,1,0])), up = cross(rt,fw), f = 1/Math.tan(cam.f*Math.PI/360), n = .15, fa = 520;
  var sx = 0, sy = 0;
  if (st.mode === 'ride') { sx = land ? -lerp(.40, .26, seg(st.p,.2,.45))*clamp((aspect-1)/.6,0,1) : 0; sy = land ? -.06 : lerp(.02,.10,seg(st.p,.25,.42)); if (aspect > 1) sx *= 1-seg(st.p,.88,1); }
  var proj = [f/aspect,0,0,0, 0,f,0,0, sx,sy,(fa+n)/(n-fa),-1, 0,0,2*fa*n/(n-fa),0];
  vp = mul(proj, [rt[0],up[0],-fw[0],0, rt[1],up[1],-fw[1],0, rt[2],up[2],-fw[2],0, -dot(rt,eye),-dot(up,eye),dot(fw,eye),1]);

  var day = o.day, blink = still ? 1 : smoothBlink(t), hz = o.hz*(.16+.84*blink), ba = t*4.6;
  var truckM = mul(T(o.tx,0,o.tz), RY(o.yaw)), bed = bedMatrix(o.tx,o.tz,o.yaw,o.bed);
  /* кола: на пътя, по рампата или върху платформата */
  var carM, carC, BX = 2.62, BT = .10;
  if (o.onBed) { carM = mul(bed.m, T(BX,BT,0)); carC = pt(carM,[0,0,0]); o.carSpin = 9; }
  else if (st.mode === 'ride' && o.winch > 0) {
    var tail = pt(bed.m,[-.28,0,0]), end = pt(bed.m,[BX,BT,0]), q = ease(o.winch), surf = function (x) { return x <= tail[0] ? 0 : (x-tail[0])*Math.tan(bed.tilt)+BT*clamp((x-tail[0])/.3,0,1); };
    var cx = lerp(0,end[0],q), yf = surf(cx+CW), yr = surf(cx-CW), pitch = Math.atan2(yf-yr,2*CW);
    carM = mul(T(cx,(yf+yr)/2,0), RZ(pitch)); carC = [cx,(yf+yr)/2,0]; o.carSpin = cx; o.cable = 1;
  } else { carM = mul(T(o.carX,o.carY,o.carZ), mul(RX(o.carRoll), RZ(o.carPitch))); carC = [o.carX,o.carY,o.carZ]; o.carSpin = 0; if (o.flat) carM = mul(carM, mul(T(0,-.045,0), mul(RZ(-.028), RX(.022)))); }
  if (st.mode === 'ride' && o.winch <= 0 && o.bed > .8 && st.p < .65) o.cable = 1;

  var hl = pt(truckM,[7.72,.74,0]), hd = norm(sub(pt(truckM,[26,-.55,-.2]), hl)), wk = pt(truckM,[5.1,2.1,0]), bc = pt(truckM,[6.2,2.75,0]);
  var nightHor = [.036,.058,.135], dayHor = [1.10,.80,.62], midHor = [.45,.33,.32], nz = [.004,.009,.032], dz = [.24,.40,.74], mz = [.07,.11,.26];
  var hor = day < .5 ? lerp3(nightHor,midHor,day*2) : lerp3(midHor,dayHor,day*2-1), zen = day < .5 ? lerp3(nz,mz,day*2) : lerp3(mz,dz,day*2-1);
  if (st.mode === 'lab') { hor = [.070,.105,.23]; zen = [.010,.018,.060]; }
  common = { u_vp: vp, u_time: t, u_cam: eye, u_hor: hor, u_zen: zen, u_day: st.mode === 'lab' ? 0 : day,
    u_sunD: norm(lerp3([-.62,.42,-.38],[.97,.115,-.16],ease(clamp(day*1.5,0,1)))), u_sunC: lerp3([.15,.20,.34],[1.9,1.18,.70],day),
    u_amb: st.mode === 'lab' ? [.070,.092,.165] : lerp3([.030,.042,.085],[.50,.56,.70],day), u_fog: lerp(.0085,.0048,day), u_alp: alpNow,
    u_hlP: hl, u_hlD: hd, u_hlI: o.hl*7.5, u_wkP: wk, u_wkI: o.wk*3.4, u_hzP: [carC[0],carC[1],carC[2]], u_hzI: hz*(st.mode === 'lab' ? .75 : 1)*1.5, u_bcP: bc, u_bcD: [Math.cos(ba),Math.sin(ba)], u_bcI: o.bc*(still ? .25 : 1)*.6,
    u_fw: fw, u_rt: rt, u_up: up, u_lens: [aspect/f, 1/f, sx, sy], u_ang: 2/(f*H), u_px: H*f,
    u_carB: [carC[0],carC[2],0,0], u_carY: carC[1], u_trkB: [o.tx+3.7*Math.cos(o.yaw),o.tz-3.7*Math.sin(o.yaw),0,0] };
  var ev = st.mode === 'lab' && st.view === 'ev', EM = new Float32Array(24);
  function em(i, c) { EM[i*3] = c[0]; EM[i*3+1] = c[1]; EM[i*3+2] = c[2]; }
  em(1,[3.2*hz,1.05*hz,.08*hz]); em(2,[0,0,0]); em(3,[.10+.5*o.hz*.2,.004,.006]); em(4,[.9*o.bc,.32*o.bc,.03*o.bc]); em(5,[2.6*o.wk,2.8*o.wk,3*o.wk]); em(6,ev ? [.25,1.5,1.9] : [0,0,0]);
  var rr = .05+.12*(1-day); em(7,[rr,rr*.6,rr*.6]);
  var paint = ev ? [.62,.70,.78] : [.42,.015,.035];

  gl.viewport(0,0,canvas.width,canvas.height); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.depthMask(false); setCommon(P.sky); bind(P.sky,B.quad,2,[['a_p',2,0]]); gl.drawArrays(gl.TRIANGLE_STRIP,0,4); gl.depthMask(true);

  function scene(mir) {
    var pr = P.mesh; setCommon(pr); bind(pr,B.mesh,11,[['a_p',3,0],['a_n',3,3],['a_c',3,6],['a_m',2,9]]); gl.uniform1f(pr.u.u_mir,mir); gl.uniform3fv(pr.u.u_paint,paint);
    function em2(i, c) { var s = EM.slice(); s[i*3] = c[0]; s[i*3+1] = c[1]; s[i*3+2] = c[2]; return s; }
    function dr(name, m) { gl.uniformMatrix4fv(pr.u.u_m,false,m); gl.drawArrays(gl.TRIANGLES,parts[name][0],parts[name][1]); }
    gl.uniform1f(pr.u.u_sn,.95); gl.uniform3fv(pr.u.u_em,EM); dr('car',carM); gl.uniform1f(pr.u.u_sn,0);
    if (o.hood) { dr('bay',carM); dr('hood', mul(carM, mul(T(1.0,.96,0), RZ(1.02)))); }
    if (ev) dr('ev',carM);
    [[CW,1],[CW,-1],[-CW,1],[-CW,-1]].forEach(function (w) { var fl = o.flat && w[0] > 0 && w[1] > 0, m = mul(carM, T(w[0],CR-(fl ? .04 : 0),w[1]*.77)); if (fl) m = mul(m, S(1.05,.80,1.12)); dr('wheel', mul(m, mul(RY(w[1] > 0 ? 0 : Math.PI), RZ((w[1] > 0 ? -1 : 1)*o.carSpin/CR)))); });
    var e2 = em2(2,[5*o.hl,4.8*o.hl,4.2*o.hl]); e2[9] = .2+1.6*o.brake; e2[10] = .01; e2[11] = .015; gl.uniform3fv(pr.u.u_em,e2);
    gl.uniform1f(pr.u.u_sn,.8); dr('truck',truckM); gl.uniform1f(pr.u.u_sn,0); dr('bed',bed.m);
    [[6.72,.92],[6.72,-.92],[1.75,.90],[1.75,-.90]].forEach(function (w) { dr('twheel', mul(truckM, mul(T(w[0],.43,w[1]), RZ(-o.travel/.43)))); });
    gl.uniform3fv(pr.u.u_em,EM);
    if (o.cable) { var a = pt(truckM,[5.05,1.16,0]), b = pt(carM,[2.1,.42,0]), v = sub(b,a), l = Math.hypot(v[0],v[1]); dr('cable', mul(T(a[0],a[1],a[2]), mul(RZ(Math.atan2(v[1],v[0])), S(l,1,1)))); }
    if (st.mode === 'ride' && st.p < .56 && mir > 0) dr('triangle', mul(T(-9.5,0,.55), RY(.12)));
    if (st.mode === 'lab') { if (st.view === 'fuel') dr('can', mul(T(-1.95,0,1.42), RY(.5))); if (st.view === 'flat') dr('spare', mul(T(2.35,CR*.97,1.35), mul(RY(-.55), RX(-.22))));
      if (mir > 0) { var s = LAB[st.view].s; dr('signpost', signM(s)); } }
    if (mir > 0) { dr('env', ident()); if (!(st.mode === 'lab' && st.view === 'ditch')) dr('berm', ident()); }
    pr = P.tex; setCommon(pr); bind(pr,B.tex,8,[['a_p',3,0],['a_uv',2,3],['a_n',3,5]]); gl.uniform1f(pr.u.u_mir,mir); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(pr.u.u_tx,0);
    function dt(name, tx, m, self) { gl.bindTexture(gl.TEXTURE_2D,tex[tx]); gl.uniform1f(pr.u.u_self,self); gl.uniform1f(pr.u.u_leaf,name === 'trees' ? 1 : 0); gl.uniformMatrix4fv(pr.u.u_m,false,m); gl.drawArrays(gl.TRIANGLES,txParts[name][0],txParts[name][1]); }
    if (mir > 0) { gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); dt('trees','trees',ident(),0); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); }
    dt('livery','livery',truckM,.10*(1-day)); dt('roof','livery',truckM,1.1*(1-day)+.1); if (st.mode === 'lab' && mir > 0) dt('sign','sign',signM(LAB[st.view].s),.55);
  }
  function signM(s) { var c = LAB[st.view].c; return mul(T(s[0],-.1,s[1]), mul(RY(Math.atan2(s[1]-c[2],c[0]-s[0])*1+.06), S(1.6,1.6,1.6))); }
  /* сияния */
  var G = [], c2, i;
  function glow(p, c, s, dir, star) { var k = 1; if (dir) { var v = norm(sub(eye,p)); k = Math.pow(clamp(dot(v,dir)*.5+.5,0,1),5); } if (k > .01) G.push([p,[c[0]*k,c[1]*k,c[2]*k],s,star||0]); }
  var fwd = norm(sub(pt(truckM,[1,0,0]),pt(truckM,[0,0,0]))), far = clamp(Math.hypot(hl[0]-eye[0],hl[2]-eye[2])/60,0,1.6);
  [.75,-.75].forEach(function (z) { c2 = o.hl*(1-day*.6); glow(pt(truckM,[7.75,.72,z]),[1.0*c2,.94*c2,.82*c2],1.5+far*2.6,fwd,1); });
  if (o.hz > 0) [[2.05,.70,.62],[2.05,.70,-.62],[-2.1,.80,.66],[-2.1,.80,-.66]].forEach(function (q) { var d = pt(carM,q), cdir = norm(sub(pt(carM,[q[0] > 0 ? 1 : -1,0,q[2]*.5]),pt(carM,[0,0,0]))); glow(d,[1.3*hz,.46*hz,.04*hz],1.15,cdir,.5); });
  for (i = 0; i < 2; i++) { var fl = still ? .3 : Math.pow(Math.max(0,Math.cos(ba+i*Math.PI+Math.atan2(eye[2]-bc[2],eye[0]-bc[0])*-1)),6); glow(pt(truckM,[6.22,2.63,i ? .6 : -.6]),[1.1*o.bc*(.2+fl),.48*o.bc*(.2+fl),.05*o.bc*(.2+fl)],1.3+far*1.2,null,.4); }
  [.82,-.82].forEach(function (z) { var b = (.10+.42*o.brake)*(1-day*.6); glow(pt(truckM,[0,.59,z]),[b,.03*b,.04*b],.8,[-fwd[0],0,-fwd[2]],0); });
  if (o.wk > 0) [.55,-.55].forEach(function (z) { var w = o.wk*.5*(1-day*.7); glow(pt(truckM,[5.12,2.06,z]),[.8*w,.9*w,1*w],1.1,[-fwd[0],0,-fwd[2]],.4); });
  if (ev) glow(pt(carM,[2.15,.57,0]),[.06,.5,.65],.9,null,0);
  function glows(mir) {
    var pr = P.glow; gl.enable(gl.BLEND); gl.blendFunc(gl.ONE,gl.ONE); gl.depthMask(false); setCommon(pr); bind(pr,B.quad,2,[['a_p',2,0]]);
    G.forEach(function (g) { gl.uniform3f(pr.u.u_c,g[0][0],g[0][1]*mir,g[0][2]); var m = mir < 0 ? 1.3 : 1; gl.uniform3f(pr.u.u_col,g[1][0]*m,g[1][1]*m,g[1][2]*m); gl.uniform2f(pr.u.u_s,mir < 0 ? g[2]*.75 : g[2],mir < 0 ? g[2]*1.9 : g[2]); gl.uniform1f(pr.u.u_star,mir < 0 ? 0 : g[3]); gl.drawArrays(gl.TRIANGLE_STRIP,0,4); });
    gl.depthMask(true); gl.disable(gl.BLEND);
  }
  scene(-1); glows(-1);
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); setCommon(P.ground); bind(P.ground,B.quad,2,[['a_p',2,0]]); gl.drawArrays(gl.TRIANGLE_STRIP,0,4); gl.disable(gl.BLEND);
  scene(1); glows(1);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE,gl.ONE); gl.depthMask(false);
  if (o.hl > 0 && day < .9) { var pr = P.beam; setCommon(pr); bind(pr,B.beam,7,[['a_p',3,0],['a_n',3,3],['a_t',1,6]]); var bi = .20*o.hl*(1-day); gl.uniform3f(pr.u.u_col,bi,bi*.95,bi*.86); [.75,-.75].forEach(function (z) { gl.uniformMatrix4fv(pr.u.u_m,false,mul(truckM, mul(T(7.7,.72,z), RZ(-.025)))); gl.drawArrays(gl.TRIANGLES,0,B.beamN); }); }
  if (o.snow > 0) { setCommon(P.snow); bind(P.snow,B.snow,4,[['a_s',4,0]]); gl.uniform1f(P.snow.u.u_k,o.snow); gl.drawArrays(gl.POINTS,0,SNOW); }
  gl.depthMask(true); gl.disable(gl.BLEND);
}
function smoothBlink(t) { var q = (t*1.35)%1; return q < .5 ? Math.min(1,q*14) : Math.max(0,1-(q-.5)*9); }

/* ---------- цикъл ---------- */
var running = false, raf = 0, last = 0, acc = 0, cnt = 0, alpNow = 0, alpT = 0, dirty = true;
function size() { var w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return false; var d = Math.min(window.devicePixelRatio || 1, coarse ? 1.75 : 1.6)*scale, a = Math.round(w*d), b = Math.round(h*d); if (canvas.width !== a || canvas.height !== b) { canvas.width = a; canvas.height = b; } W = a; H = b; aspect = a/b; return true; }
function frame(now) {
  raf = 0; if (!running || !S0.ready) return;
  var dt = Math.min(.05,(now-last)/1000 || .016), raw = now-last; last = now; S0.dt = dt;
  if (still) S0.time = 1.1; else if (!S0.paused) S0.time += dt;
  var k = still ? 1 : 1-Math.exp(-dt*7); S0.p += (S0.pT-S0.p)*k; if (Math.abs(S0.pT-S0.p) < 1e-5) S0.p = S0.pT; alpNow += (alpT-alpNow)*(still ? 1 : 1-Math.exp(-dt*3));
  if (size()) render();
  /* ако устройството не смогва, намаляваме резолюцията, не плавността */
  if (raw < 200) { acc += raw; cnt++; } if (cnt >= 40) { var avg = acc/cnt; if (avg > 24 && scale > .5) scale = Math.max(.5,scale*.82); acc = cnt = 0; }
  if (still) { running = false; return; }
  raf = requestAnimationFrame(frame);
}
function start() { if (!S0.ready) { S0.want = true; return; } if (running && !still) return; running = true; last = performance.now(); if (!raf) raf = requestAnimationFrame(frame); }
function stop() { running = false; S0.want = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
function poke() { if (still && S0.ready) { running = false; start(); } }

function snap(host) {
  if (!size()) return; render(); var c = host.querySelector('.road-snap');
  if (!c) { c = document.createElement('canvas'); c.className = 'road-snap'; c.setAttribute('aria-hidden','true'); host.insertBefore(c, host.firstChild); }
  c.width = canvas.width; c.height = canvas.height; c.getContext('2d').drawImage(canvas,0,0);
}
/* подготовката върви на малки стъпки, за да не спира страницата */
var initRun = 0;
function init(done) {
  var run = ++initRun, names = Object.keys(SRC), par, steps = [function () { gl.getExtension('OES_standard_derivatives'); par = gl.getExtension('KHR_parallel_shader_compile'); names.forEach(compile); }];
  if (!meshDone) { V = []; TXV = []; steps = steps.concat(buildMeshes(), function () { buildTex(); meshDone = true; }); }
  steps.push(buildBuffers, function () { tex = {}; drawLivery(); drawSign(); }, drawTrees);
  names.forEach(function (n) { steps.push(function () { if (par && !gl.getProgramParameter(PEND[n].p, par.COMPLETION_STATUS_KHR)) return true; build(n); }); });
  function finish() { if (typeof done === 'function') done(); }
  (function next() {
    if (run !== initRun || gl.isContextLost()) return;
    var wait = 0; try { if (steps[0]() === true) wait = 30; else steps.shift(); } catch (e) { console.warn('Сцената не се зареди:', e.message); API.ok = false; document.documentElement.classList.add('no-gl'); finish(); return; }
    if (steps.length) setTimeout(next, wait); else { ready(); finish(); }
  })();
}
function ready() {
  gl.clearColor(.02,.05,.2,1);
  S0.ready = true; if (size()) { S0.dt = .016; S0.time = S0.time || 1.1; S0.p = S0.pT; render(); } canvas.classList.add('on'); if (S0.want || still) start();
  if (document.fonts && document.fonts.load) document.fonts.load('500 40px Tektur','Пътна помощ 088').then(function () { drawLivery(); drawSign(); poke(); }, function () {});
}
canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); S0.ready = false; stop(); canvas.classList.remove('on'); });
canvas.addEventListener('webglcontextrestored', function () { S0.want = true; init(); });
addEventListener('resize', poke);

var API = window.RoadScene = {
  ok: true, canvas: canvas, init: init, start: start, stop: stop,
  /* един canvas обслужва две места: в старото остава последният кадър като неподвижна картина */
  mount: function (el, mode) {
    if (canvas.parentNode !== el) { if (canvas.parentNode && S0.ready) snap(canvas.parentNode); var c = el.querySelector('.road-snap'); el.insertBefore(canvas, c ? c.nextSibling : el.firstChild); }
    if (mode) API.setMode(mode);
    if (S0.ready && size()) render();
    poke();
  },
  /* единична неподвижна картина от сцената (за илюстрации другаде по страницата) */
  shot: function (el, view) { var from = canvas.parentNode, m = S0.mode, v = S0.view; el.insertBefore(canvas, el.firstChild); S0.view = view; S0.mode = 'lab'; labCam = null; snap(el); S0.view = v; S0.mode = m; labCam = null; if (from) from.insertBefore(canvas, from.firstChild); },
  /* пауза: снегът, мигачите и маяците спират, скролът продължава да работи */
  setPaused: function (on) { S0.paused = on; },
  setProgress: function (p) { S0.pT = clamp(p,0,1); poke(); },
  setMode: function (m) { if (S0.mode === m) return; S0.mode = m; labCam = null; alpNow = alpT = m === 'lab' ? alpLab : 0; poke(); },
  setLab: function (o) { if (o.view && LAB[o.view]) S0.view = o.view; if (o.place && o.place !== place) { place = o.place; if (S0.ready) drawSign(); } alpLab = o.alpine ? 1 : 0; if (S0.mode === 'lab') alpT = alpLab; poke(); },
  debug: S0
};
var alpLab = 0;
})();
