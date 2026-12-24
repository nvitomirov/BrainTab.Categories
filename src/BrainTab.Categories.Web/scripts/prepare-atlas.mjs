// Temporary asset preparation for FE-32. Run from the frontend directory.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFileSync, writeFileSync } from 'node:fs';

function report(name, bytes) {
  const data = bytes.toString('base64');
  for (let i = 0; i < data.length; i += 2048) console.log('ATLAS_' + name + '_' + i + '=' + data.slice(i, i + 2048));
}
const path = 'src/assets/textures/pattern_atlas_christmas.webp';
const tile = await loadImage(readFileSync(path));
const w=tile.width,h=tile.height,ctx=createCanvas(w,h).getContext('2d');
ctx.drawImage(tile,0,0);
const pixels=ctx.getImageData(0,0,w,h).data;
const rgb=Buffer.alloc(w*h*3);
for(let i=0;i<w*h;i++)for(let k=0;k<3;k++)rgb[3*i+k]=pixels[4*i+k];
const N=w*h,mask=new Int32Array(N),parts=[null],min=i=>Math.min(rgb[3*i],rgb[3*i+1],rgb[3*i+2]);
for(let i=0;i<N;i++)if(min(i)<211)mask[i]=-1;
let links=[];for(let y=-4;y<=4;y++)for(let x=-4;x<=4;x++)if(x*x+y*y<=16)links.push(y*w+x);
for(let i=0;i<N;i++)if(mask[i]===-1){
 let id=parts.length, q=[i], x0=w,y0=h,x1=0,y1=0;mask[i]=id;
 for(let j=0;j<q.length;j++){
   const v=q[j], x=v%w,y=v/w|0;
   x0=Math.min(x,x0);y0=Math.min(y,y0);x1=Math.max(x,x1);y1=Math.max(y,y1);
   for(let d of links)if(mask[v+d]===-1){mask[v+d]=id;q.push(v+d)}
 }
 parts.push({id,x0,y0,x1,y1,n:q.length,q,dx:0,dy:0});
}
let all=parts.slice(1).filter(p=>p.n>=5);
let edge=all.filter(p=>p.x0<35||p.y0<35||p.x1>w-36||p.y1>h-36);
console.log(all.length,edge.length);

console.log(edge.map(p=>p.id+' '+[p.x0,p.y0,p.x1,p.y1].join(',')).join('\n'));
// Assign the original decoration pixels and their anti-aliased edges to the nearest motif.
const owner=mask.slice(), dist=new Uint16Array(N).fill(65535);
for(let p of all)for(let i of p.q)dist[i]=0;
for(let p of all)for(let i of p.q){
 if(mask[i+1]===p.id&&mask[i-1]===p.id&&mask[i+w]===p.id&&mask[i-w]===p.id)continue;
 for(let y=-5;y<=5;y++)for(let x=-5;x<=5;x++){
  let j=i+x+y*w,d=x*x+y*y;
  if(d<dist[j]){owner[j]=p.id;dist[j]=d}
 }
}
// Wrap the atlas while preserving clearance around each individual illustration.
function pack(size){
 const pos=(x,y)=>((y+size)%size)*size+(x+size)%size;
 const occupied=new Int32Array(size*size);
 const paint=(p,val)=>{for(let i of p.q)occupied[pos(i%w+p.dx,(i/w|0)+p.dy)]=val};
 for(let p of all)paint(p,p.id);
 let seed=911,random=()=>((seed=seed*16807%2147483647)/2147483647);
 function fits(p,dx,dy){
  return p.clear.every(v=>!occupied[pos(v%size+dx,(v/size|0)+dy)]);
 }
 for(let p of edge) {
  const border=new Set();
  for(let i of p.q){
   if(mask[i+1]===p.id&&mask[i-1]===p.id&&mask[i+w]===p.id&&mask[i-w]===p.id)continue;
   for(let x=-5;x<=5;x++)for(let y=-5;y<=5;y++)if(x*x+y*y<=25)border.add(pos(i%w+x,(i/w|0)+y));
  }
  p.clear=[...border,...p.q];
 }
 for(let p of edge.sort((a,b)=>b.n-a.n)){
  paint(p,0);
  let x=p.x0<35?-1:p.x1>w-36?1:0,y=p.y0<35?-1:p.y1>h-36?1:0;
  let best=-1e9;
  for(let k=0;k<120;k++){
    let dx=Math.round(x*random()*24+random()*12-6),dy=Math.round(y*random()*24+random()*12-6);
    let score=dx*x+dy*y-0.5*Math.abs(dx*y+dy*x);
    if(score>best&&fits(p,dx,dy)){best=score;p.dx=dx;p.dy=dy}
  }
  paint(p,p.id);
 }
 const canvas=createCanvas(size,size),out=canvas.getContext('2d'),batch=out.createImageData(size,size);
 batch.data.fill(255);
 for(let p of all)p.owned=[];
 for(let i=0;i<N;i++){let p=parts[owner[i]];if(p&&p.owned)p.owned.push(i)}
 function draw(p,dx,dy){
  for(let i of p.owned){
    let j=pos(i%w+dx,(i/w|0)+dy);
    for(let k=0;k<3;k++)batch.data[4*j+k]=Math.min(batch.data[4*j+k],rgb[3*i+k]);
  }
 }
 for(let p of all)draw(p,p.dx,p.dy);
 for(let k=0;k<480;k++){
   const p=parts[[4,14,18,91,221,295,430,431,433,434,6][k%11]];
   let a=Math.floor(random()*size),b=Math.floor(random()*32)-16;
   let dx=(k%2?a:b)-Math.floor((p.x0+p.x1)/2),dy=(k%2?b:a)-Math.floor((p.y0+p.y1)/2);
   if(fits(p,dx,dy)){draw(p,dx,dy);paint({...p,dx,dy},p.id)}
 }
 out.putImageData(batch,0,0);
 return canvas.encodeSync('webp',93);
}
const bytes=pack(1254);
const packed=await loadImage(bytes);
const grid=createCanvas(1020,1020), g=grid.getContext('2d');
for(let x=0;x<3;x++)for(let y=0;y<3;y++)g.drawImage(packed,x*340,y*340,340,340);
report('GRID',grid.encodeSync('webp',87));
report('TILE',bytes);
writeFileSync(path,bytes);
