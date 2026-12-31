// OpenStreetMap nodes 11547532837/42 and ways 1242625970, 1408610869.
// Positions are local metres. Heights, dishes and bracing are illustrative.
function ridgeAntennas(scene,camera,height,hit){
 const V=THREE.Vector3,box=new THREE.BoxGeometry(),dish=new THREE.CylinderGeometry(1,1,1,16);
 const group=new THREE.Group(),targets=[];
 group.name='Big Rock Ridge';scene.add(group);
 let hovered=false;
 function site(x,z,h,sx,sz,width,depth,yaw){
  const vertices=[],colors=[],origin=new V(x,height(x,z),z);
  const up=new V(0,1,0),temp=new V(),normal=new V();
  function piece(geometry,at,rotation,size,tint){
   const {position,normal:n}=geometry.attributes,c=new THREE.Color(tint);
   for(const i of geometry.index.array){
    temp.fromBufferAttribute(position,i).multiply(size).applyQuaternion(rotation).add(at);
    normal.fromBufferAttribute(n,i).applyQuaternion(rotation);
    const light=.72+.2*normal.y-.12*normal.x-.08*normal.z;
    vertices.push(temp.x,temp.y,temp.z);
    colors.push(c.r*light,c.g*light,c.b*light);
   }
  }
  function bar(a,b,w,color){
   const delta=b.clone().sub(a);
   piece(box,a.clone().lerp(b,.5),new THREE.Quaternion().setFromUnitVectors(up,delta.clone().normalize()),new V(w,delta.length(),w),color);
  }
  const steel=0xb8bcbc,paint=0xc85943,white=0xfff4d8;
  const leg=(i,j)=>new V((i===0||i===3?-1:1)*(3-.29*j),j*(h-6)/8-1,(i<2?-1:1)*(3-.29*j));
  for(let j=0;j<8;j++)for(let i=0;i<4;i++){
   const next=(i+1)%4,base=leg(i,j),top=leg(i,j+1);
   const color=j===3||j===6?paint:steel;
   bar(base,top,.42,color);bar(top,leg(next,j+1),.25,color);
   bar(base,leg(next,j+1),.23,color);bar(leg(next,j),top,.23,color);
  }
  bar(new V(0,h-10,0),new V(0,h,0),.55,white);
  bar(new V(0,h-.9,0),new V(0,h+.2,0),1.1,0xff532f);
  for(let i=0;i<4;i++){
   const angle=i*2.4+yaw,dir=new V(Math.sin(angle),0,Math.cos(angle));
   const a=new V(0,h*(.42+i*.105),0),b=a.clone().addScaledVector(dir,3.25);
   bar(a,b,.32,steel);
   piece(dish,b,new THREE.Quaternion().setFromUnitVectors(up,dir),new V(1.55,.9,1.55),white);
   const panel=dir.clone().multiplyScalar(1.8);
   panel.y=h-9;bar(panel,panel.clone().add(new V(0,4.3,0)),.8,white);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  const mast=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({vertexColors:true}));
  mast.position.copy(origin);group.add(mast);
  const hut=new THREE.Group();
  hut.position.set(sx,height(sx,sz),sz);hut.rotation.y=-yaw;group.add(hut);
  for(const [y,w,d,t,c] of [[.5,width,depth,6,0xb1a492],[3.8,width+.6,depth+.6,.6,0xf0e4c7]]){
   const part=new THREE.Mesh(box,new THREE.MeshBasicMaterial({color:c}));
   part.scale.set(w,t,d);part.position.y=y;hut.add(part);
  }
  targets.push({mast,hut,h,width,scale:1});
 }
 site(-2515.6,-2997.9,34,-2513.2,-3006,8,9,.32);
 site(-2380.8,-2956.4,43,-2392.5,-2961.7,19,9,.44);
 function update(show){
  group.visible=show;
  if(!show){highlight(false);return}
  for(const t of targets){
   // Keep the lattice readable at valley scale without displacing its foot.
   const metres=camera.position.distanceTo(t.mast.position)*2*Math.tan(camera.fov*Math.PI/360)/innerHeight;
   t.scale=THREE.MathUtils.clamp(metres*17/t.h,1,3.6);
   t.mast.scale.setScalar(t.scale);
  }
 }
 function highlight(on){
  if(hovered===on)return;
  hovered=on;
  for(const t of targets){
   t.mast.material.color.setRGB(on?1.4:1,on?2:1,on?2.4:1);
   t.hut.children[1].material.color.setHex(on?0x9ff8ff:0xf0e4c7);
  }
 }
 const a=new V(),b=new V(),point=new V();
 function screen(p){
  p.project(camera);p.x=(p.x+1)*innerWidth/2;p.y=(1-p.y)*innerHeight/2;return p;
 }
 function at(e){
  if(!group.visible)return false;
  const margin=e.pointerType==='touch'?18:6;
  for(const t of targets){
   for(const hut of [false,true]){
    const base=hut?t.hut.position:t.mast.position;
    const h=hut?4:t.h*t.scale;
    screen(a.copy(base));b.copy(base);b.y+=h;screen(b);
    if(Math.abs(b.z)>1)continue;
    const dx=b.x-a.x,dy=b.y-a.y;
    const u=THREE.MathUtils.clamp(((e.clientX-a.x)*dx+(e.clientY-a.y)*dy)/(dx*dx+dy*dy||1),0,1);
    const x=a.x+u*dx,y=a.y+u*dy;
    const metres=camera.position.distanceTo(base)*2*Math.tan(camera.fov*Math.PI/360)/innerHeight;
    const radius=hut?t.width/2:4*t.scale;
    if(Math.hypot(e.clientX-x,e.clientY-y)>margin+radius/metres)continue;
    const ground=hit(x,y);
    point.copy(base);point.y+=h*u;
    const distance=camera.position.distanceTo(point);
    if(!ground||distance<=camera.position.distanceTo(point.set(ground[0],height(...ground),ground[1]))+radius+3)return true;
   }
  }
  return false;
 }
 return {at,highlight,update};
}
