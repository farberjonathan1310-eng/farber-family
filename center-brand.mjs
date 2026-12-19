import fs from 'node:fs';
import { PNG } from 'pngjs';
// Preserve each retained original pixel; only translate the approved artwork.
export function centeredIcon(size){
 const original=PNG.sync.read(fs.readFileSync(new URL('./public/resources/farber-brand-'+size+'.png',import.meta.url)));
 if(original.width!==size||original.height!==size)throw Error('Original FARBER icon has unexpected dimensions');
 let left=size,right=-1,top=size,bottom=-1;
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const i=(y*size+x)*4,r=original.data[i],g=original.data[i+1],b=original.data[i+2];
  if(r>100&&g>65&&r-b>15&&original.data[i+3]>127){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
 }
 if(right<left||bottom<top)throw Error('Original gold frame not detected');
 const dx=Math.floor((size-1-left-right)/2),dy=Math.floor((size-1-top-bottom)/2);
 if(Math.abs(dx)>size*.08||Math.abs(dy)>size*.08)throw Error('Unexpected icon geometry');
 const out=new PNG({width:size,height:size});
 for(let i=3;i<out.data.length;i+=4)out.data[i]=255;
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const X=x+dx,Y=y+dy;if(X<0||X>=size||Y<0||Y>=size)continue;
   const i=(y*size+x)*4,j=(Y*size+X)*4;original.data.copy(out.data,j,i,i+4);
 }
 if(Math.abs((left+dx)-(size-1-right-dx))>1||Math.abs((top+dy)-(size-1-bottom-dy))>1)throw Error('Frame centering verification failed');
 return PNG.sync.write(out);
}
