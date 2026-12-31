// Rain is relative depth per 3 m cell. Both drainage grids receive the same
// amount: four fine cells add to the volume of one coarse cell.
function rainField(width,height,x0,z0){
 const cells=new Map();
 function point(x,z){
  const j=Math.floor((x-x0)/3),i=Math.floor((z-z0)/3);
  if(i>=0&&i<height&&j>=0&&j<width)cells.set(i*width+j,1);
 }
 function stamp(x,z,radius,amount){
  const cx=(x-x0)/3-.5,cz=(z-z0)/3-.5,r=radius/3;
  for(let i=Math.max(0,Math.ceil(cz-r));i<=Math.min(height-1,cz+r);i++){
   for(let j=Math.max(0,Math.ceil(cx-r));j<=Math.min(width-1,cx+r);j++){
    const t=1-((i-cz)**2+(j-cx)**2)/(r*r);
    if(t<=0)continue;
    const k=i*width+j;
    cells.set(k,(cells.get(k)||0)+amount*t*t);
   }
  }
 }
 // Visit only wetted routes. Each junction waits for all upstream branches
 // before forwarding its combined volume to its downstream neighbor.
 function route(coarse,next){
  const nodes=new Map(),queue=[];
  for(const [cell,rain] of cells){
   let k=coarse?Math.floor(cell/width/2)*(width/2)+Math.floor(cell%width/2):cell;
   const source=k;
   while(k>=0&&!nodes.has(k)){
    const dest=next(k);
    nodes.set(k,{dest,q:0,incoming:0,dist:Infinity,drain:0});
    k=dest;
   }
   const node=nodes.get(source);
   node.q+=rain;node.dist=0;
  }
  for(const {dest} of nodes.values())if(dest>=0)nodes.get(dest).incoming++;
  for(const [k,n] of nodes)if(!n.incoming)queue.push(k);
  for(let i=0;i<queue.length;i++){
   const k=queue[i],n=nodes.get(k);
   if(n.dest<0)continue;
   const down=nodes.get(n.dest),d=Math.abs(k-n.dest),cols=coarse?width/2:width;
   n.length=(coarse?6:3)*(d===1||d===cols?1:Math.SQRT2);
   down.q+=n.q;
   down.dist=Math.min(down.dist,n.dist+n.length);
   down.drain=Math.max(down.drain,n.drain+n.length);
   if(!--down.incoming)queue.push(n.dest);
  }
  // A closed loop in the input has no defined outlet. Never recirculate it.
  for(const n of nodes.values())if(n.incoming)n.dest=-1;
  return nodes;
 }
 return {cells,point,stamp,route};
}
