/* ====== 成就系统 ====== */
var ACHIEVEMENTS=[
  {id:'first',   icon:'🎉', name:'首圈之地',   desc:'第一次圈到地盘'},
  {id:'land50',  icon:'🏠', name:'小地主',     desc:'累计圈地 50 格'},
  {id:'land200', icon:'🏘️', name:'地主',      desc:'累计圈地 200 格'},
  {id:'land500', icon:'🏰', name:'大地主',     desc:'累计圈地 500 格'},
  {id:'land1000',icon:'👑', name:'地产大亨',   desc:'累计圈地 1000 格'},
  {id:'run5',    icon:'👟', name:'跑者入门',   desc:'累计跑步 5 次'},
  {id:'run20',   icon:'🏃', name:'跑步健将',   desc:'累计跑步 20 次'},
  {id:'streak7', icon:'🔥', name:'坚持就是胜利',desc:'连续 7 天跑步'},
  {id:'streak30',icon:'🏅', name:'月度勋章',   desc:'连续 30 天跑步'},
  {id:'rob50',   icon:'⚔️', name:'掠夺者',     desc:'累计抢地 50 格'},
  {id:'km10',    icon:'🛤️', name:'万里长征',   desc:'累计跑步 10 km'},
  {id:'marathon',icon:'🥇', name:'马拉松之魂', desc:'单次跑步超过 10 km'},
];
/* 检查并解锁成就(结算时调用) 返回新解锁列表 */
function checkAchievements(runDistKm,gainedThisRun,stolenThisRun){
  if(!save.achieved||typeof save.achieved!=='object')save.achieved={};
  var stats={
    land:myCellCount(),
    runs:save.runs||0,
    streak:save.streak||0,
    rob:save.grabbed||0,
    km:save.totalKm||0
  };
  var newly=[];
  ACHIEVEMENTS.forEach(function(a){
    if(save.achieved[a.id])return;
    var ok=false;
    switch(a.id){
      case 'first':   ok=stats.land>=1;break;
      case 'land50':  ok=stats.land>=50;break;
      case 'land200': ok=stats.land>=200;break;
      case 'land500': ok=stats.land>=500;break;
      case 'land1000':ok=stats.land>=1000;break;
      case 'run5':    ok=stats.runs>=5;break;
      case 'run20':   ok=stats.runs>=20;break;
      case 'streak7': ok=stats.streak>=7;break;
      case 'streak30':ok=stats.streak>=30;break;
      case 'rob50':   ok=stats.rob>=50;break;
      case 'km10':    ok=stats.km>=10;break;
      case 'marathon':ok=runDistKm>=10;break;
    }
    if(ok){
      save.achieved[a.id]=1;
      newly.push(a);
    }
  });
  return newly;
}
/* 成就解锁弹幕展示 */
function showAchievements(list){
  list.forEach(function(a,i){
    setTimeout(function(){
      banner(a.icon+' 成就解锁：'+a.name,'🏆');
      beep(880,.2,'triangle',.12,1318);
    },i*1600+800);
  });
}

/* ====== 分享战报卡片 ====== */
/* Canvas 生成 1080x1400 战报图 → 长按保存/分享 */
function makeShareCard(result){
  var cv=document.createElement('canvas');
  cv.width=1080;cv.height=1400;
  var ctx=cv.getContext('2d');
  /* 背景 */
  var g=ctx.createLinearGradient(0,0,0,1400);
  g.addColorStop(0,'#161b2c');g.addColorStop(1,'#0d1017');
  ctx.fillStyle=g;ctx.fillRect(0,0,1080,1400);
  /* 顶部标题 */
  ctx.textAlign='center';
  ctx.fillStyle='#ffd166';
  ctx.font='900 64px "PingFang SC",sans-serif';
  ctx.fillText('跑 步 圈 地',540,140);
  ctx.fillStyle='#7a8199';
  ctx.font='400 28px "PingFang SC",sans-serif';
  ctx.fillText(profile.name+' · '+new Date().toLocaleDateString(),540,195);
  /* 中部地图区(截当前地图) */
  try{
    var mapCanvas=document.querySelector('#map .leaflet-pane');
    if(mapCanvas){
      /* Leaflet 用 img 瓦片,不能直接导出。画简化版:轨迹+格子示意 */
    }
  }catch(e){}
  drawShareMap(ctx,result);
  /* 数字战报 */
  var y=900;
  ctx.fillStyle='#eef1f8';
  ctx.font='900 52px "PingFang SC",sans-serif';
  ctx.fillText('+'+result.gained+' 格',540,y);
  ctx.fillStyle='#7a8199';
  ctx.font='400 30px "PingFang SC",sans-serif';
  ctx.fillText('本次圈地',540,y+45);
  /* 三列数据 */
  y=1080;
  var cvals=[
    [(traceLength()/1000).toFixed(2)+'km','跑步距离'],
    [Math.floor((Date.now()-startedAt)/60000)+'分','用时'],
    [(myCellCount()*0.0004).toFixed(2)+'','总地盘km²']
  ];
  cvals.forEach(function(c,i){
    var x=540+(i-1)*320;
    ctx.fillStyle='#ffd166';
    ctx.font='900 44px "PingFang SC",sans-serif';
    ctx.fillText(c[0],x,y);
    ctx.fillStyle='#7a8199';
    ctx.font='400 26px "PingFang SC",sans-serif';
    ctx.fillText(c[1],x,y+42);
  });
  /* 成就徽章 */
  var ach=achievedCount();
  ctx.fillStyle='#4dd0a4';
  ctx.font='900 34px "PingFang SC",sans-serif';
  ctx.fillText('🏅 成就 '+ach+'/'+ACHIEVEMENTS.length+' · 连续'+(save.streak||1)+'天',540,1210);
  /* 底部二维码位 */
  ctx.fillStyle='rgba(255,209,102,.9)';
  ctx.font='900 40px "PingFang SC",sans-serif';
  ctx.fillText('跑一圈，地就是你的',540,1310);
  ctx.fillStyle='#7a8199';
  ctx.font='400 24px "PingFang SC",sans-serif';
  ctx.fillText(location.origin,540,1360);
  return cv;
}
/* 简化地图绘制:轨迹折线+地盘格 */
function drawShareMap(ctx,result){
  var x0=90,y0=250,w=900,h=560;
  ctx.fillStyle='rgba(255,255,255,.03)';
  roundRectShare(ctx,x0,y0,w,h,24);ctx.fill();
  ctx.strokeStyle='rgba(255,255,255,.08)';ctx.lineWidth=2;
  roundRectShare(ctx,x0,y0,w,h,24);ctx.stroke();
  if(!trace||trace.length<4)return;
  /* 轨迹包围盒映射到卡片区域 */
  var minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9;
  var ORG=null;
  var pts=trace.map(function(p){
    if(!ORG)ORG={lat:p.lat,lng:p.lng,mPerLat:111320,mPerLng:111320*Math.cos(p.lat*Math.PI/180)};
    var x=(p.lng-ORG.lng)*ORG.mPerLng,y=(p.lat-ORG.lat)*ORG.mPerLat;
    minX=Math.min(minX,x);maxX=Math.max(maxX,x);
    minY=Math.min(minY,y);maxY=Math.max(maxY,y);
    return {x:x,y:y};
  });
  var span=Math.max(maxX-minX,maxY-minY,1);
  var scale=(Math.min(w,h)-80)/span;
  var cx=(x0+w/2),cy=(y0+h/2);
  var mx=(minX+maxX)/2,my=(minY+maxY)/2;
  /* 地盘格子(金色) */
  ctx.fillStyle='rgba(255,209,102,.55)';
  Object.keys(save.cells).slice(0,300).forEach(function(k){
    var parts=k.split(',');
    var gx=+parts[0]*20,gy=+parts[1]*20;
    var sx=cx+(gx-mx)*scale,sy=cy-(gy-my)*scale;
    if(sx>x0+8&&sx<x0+w-8&&sy>y0+8&&sy<y0+h-8){
      ctx.fillRect(sx-1,sy-1,Math.max(2,scale*20/3),Math.max(2,scale*20/3));
    }
  });
  /* 轨迹(青色) */
  ctx.strokeStyle='#4de3ff';
  ctx.lineWidth=5;ctx.lineJoin='round';ctx.lineCap='round';
  ctx.shadowColor='rgba(77,227,255,.8)';ctx.shadowBlur=12;
  ctx.beginPath();
  pts.forEach(function(p,i){
    var sx=cx+(p.x-mx)*scale,sy=cy-(p.y-my)*scale;
    sx=Math.max(x0+15,Math.min(x0+w-15,sx));
    sy=Math.max(y0+15,Math.min(y0+h-15,sy));
    if(i===0)ctx.moveTo(sx,sy);else ctx.lineTo(sx,sy);
  });
  ctx.stroke();
  ctx.shadowBlur=0;
  /* 起终点标记 */
  if(pts.length){
    var s0=pts[0],sN=pts[pts.length-1];
    ctx.fillStyle='#4dd0a4';
    ctx.beginPath();ctx.arc(cx+(s0.x-mx)*scale,cy-(s0.y-my)*scale,10,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#ff5c8a';
    ctx.beginPath();ctx.arc(cx+(sN.x-mx)*scale,cy-(sN.y-my)*scale,10,0,Math.PI*2);ctx.fill();
  }
}
function roundRectShare(ctx,x,y,w,h,r){
  ctx.beginPath();
  ctx.moveTo(x+r,y);
  ctx.arcTo(x+w,y,x+w,y+h,r);
  ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r);
  ctx.arcTo(x,y,x+w,y,r);
  ctx.closePath();
}
function achievedCount(){
  return Object.keys(save.achieved||{}).length;
}
