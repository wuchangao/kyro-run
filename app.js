'use strict';
/* ============================================================
 * 跑步圈地 GPS 版 —— KYRO 式真实世界圈地
 * 架构：Leaflet 地图 + Geolocation 真实定位 + 米制圈地算法
 * 模式：GPS（手机真实跑步） / Demo（点击地图画轨迹）
 * 数据：localStorage 持久化（单机版；后续可换服务端）
 * ============================================================ */

/* ====== 配置 ====== */
var CFG={
  cellMeters: 20,           /* 圈地格子边长：20m 真实网格 */
  minLoopMeters: 60,        /* 最小环周长，防 GPS 抖动误圈 */
  gpsMaxSpeed: 12,          /* m/s，超过视为作弊点丢弃 */
  gpsJumpMeters: 60,        /* 瞬移距离阈值，丢弃 */
  strokeMinMeters: 2.5,     /* 轨迹平滑：小于此间距合并 */
  areaFactor: 0.0004,       /* 每格 = 20m*20m = 400m² = 0.0004 km² */
};
var RIVALS=[
  {name:'王哥',  color:'#5eb8ff', body:'rgba(46,111,162,.55)'},
  {name:'李姐',  color:'#ff7854', body:'rgba(158,66,44,.55)'},
  {name:'小张',  color:'#d472e8', body:'rgba(127,52,133,.55)'},
  {name:'老刘',  color:'#4dd0a4', body:'rgba(40,128,95,.55)'},
];
var ME={name:'你',color:'#ffd166',body:'rgba(191,143,31,.5)'};

/* ====== WGS-84 → GCJ-02 纠偏（高德底图坐标系）====== */
var GCJ_ENABLED=true;
function wgs2gcj(lat,lng){
  if(!GCJ_ENABLED)return {lat:lat,lng:lng};
  if(lng<72.004||lng>137.8347||lat<0.8293||lat>55.8271)return {lat:lat,lng:lng};
  var a=6378245.0, ee=0.00669342162296594323;
  function transformLat(x,y){
    var ret=-100.0+2.0*x+3.0*y+0.2*y*y+0.1*x*y+0.2*Math.sqrt(Math.abs(x));
    ret+=(20.0*Math.sin(6.0*x*Math.PI)+20.0*Math.sin(2.0*x*Math.PI))*2.0/3.0;
    ret+=(20.0*Math.sin(y*Math.PI)+40.0*Math.sin(y/3.0*Math.PI))*2.0/3.0;
    ret+=(160.0*Math.sin(y/12.0*Math.PI)+320*Math.sin(y*Math.PI/30.0))*2.0/3.0;
    return ret;
  }
  function transformLng(x,y){
    var ret=300.0+x+2.0*y+0.1*x*x+0.1*x*y+0.1*Math.sqrt(Math.abs(x));
    ret+=(20.0*Math.sin(6.0*x*Math.PI)+20.0*Math.sin(2.0*x*Math.PI))*2.0/3.0;
    ret+=(20.0*Math.sin(x*Math.PI)+40.0*Math.sin(x/3.0*Math.PI))*2.0/3.0;
    ret+=(150.0*Math.sin(x/12.0*Math.PI)+300.0*Math.sin(x/30.0*Math.PI))*2.0/3.0;
    return ret;
  }
  var dLat=transformLat(lng-105.0,lat-35.0);
  var dLng=transformLng(lng-105.0,lat-35.0);
  var radLat=lat/180.0*Math.PI;
  var magic=Math.sin(radLat);
  magic=1-ee*magic*magic;
  var sqrtMagic=Math.sqrt(magic);
  dLat=(dLat*180.0)/((a*(1-ee))/(magic*sqrtMagic)*Math.PI);
  dLng=(dLng*180.0)/(a/sqrtMagic*Math.cos(radLat)*Math.PI);
  return {lat:lat+dLat,lng:lng+dLng};
}
/* 用途：地图显示时把 WGS 坐标转 GCJ；地格存档统一用 WGS，换底图不失真 */

/* ====== 手机体验修复：屏幕常亮 + WebView 检测 ====== */
var wakeLock=null;
async function keepScreenAwake(){
  try{
    if('wakeLock' in navigator){
      wakeLock=await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release',function(){
        /* 释放后重新申请 */
      });
    }
  }catch(e){}
}
/* 页面可见时重新申请常亮（锁屏回来续上） */
document.addEventListener('visibilitychange',function(){
  if(document.visibilityState==='visible'){
    /* 回到前台:重新申请屏幕常亮 */
    if(!wakeLock)keepScreenAwake();
    /* 跑步中切回来:提示续跑+立刻刷新GPS */
    if(tracking&&mode==='gps'){
      if(navigator.geolocation&&watchId){
        /* 重启 watch(触发立即定位) */
        navigator.geolocation.clearWatch(watchId);
        startGPS();
      }
      var gap=Math.floor((Date.now()-(window.__lastVisible||Date.now()))/1000);
      if(gap>10){
        toast('欢迎回来！离开了 '+gap+' 秒，轨迹已继续记录');
        banner('继续跑！','🏃');
      }
      /* iOS 补点:系统缓存的后台位置会在 watch 重启后吐出 */
    }
    window.__lastVisible=Date.now();
  } else {
    window.__lastVisible=Date.now();
    /* 切后台前:立即保存会话(防杀进程) */
    if(typeof saveSession==='function')saveSession();
  }
});

/* 微信内置浏览器检测：强烈提示用系统浏览器（GPS+瓦片兼容性） */
function isWeChatWebView(){
  return /MicroMessenger/i.test(navigator.userAgent);
}

/* ====== 崩溃/刷新保护：跑步中自动保存会话 ====== */
var SESSION_KEY='kyro_session_v1';
function saveSession(){
  if(!tracking||trace.length<4)return;
  try{
    sessionStorage.setItem(SESSION_KEY,JSON.stringify({
      mode:mode,trace:trace.filter(function(p,i){return i%2===0;}),
      startedAt:startedAt,sessionGain:sessionGain,sessionSteal:sessionSteal,sessionLost:sessionLost
    }));
  }catch(e){}
}
function clearSession(){
  try{sessionStorage.removeItem(SESSION_KEY);}catch(e){}
}
/* 页面加载时检测未完成的跑步(刷新/崩溃恢复) */
function recoverSession(){
  var raw=null;
  try{raw=sessionStorage.getItem(SESSION_KEY);}catch(e){}
  if(!raw)return null;
  try{
    var s=JSON.parse(raw);
    if(s&&s.trace&&s.trace.length>=4)return s;
  }catch(e){}
  return null;
}

var $=function(id){return document.getElementById(id);};
var mode=null;            /* 'gps' | 'demo' */
var running=false, tracking=false;
var watchId=null;
var trace=[];             /* 本次轨迹 [{lat,lng}] */
var startPos=null;
var startedAt=0;
var sessionGain=0,sessionSteal=0,sessionLost=0;

/* ====== 持久化 ====== */
var SAVE_KEY='kyro_gps_v1';
var save={runs:0,streak:0,lastDay:'',bestArea:0,cells:{},rivalCells:{},history:[]};
function loadSave(){
  try{
    var raw=localStorage.getItem(SAVE_KEY);
    if(raw)save=JSON.parse(raw);
  }catch(e){}
  var today=new Date().toDateString();
  if(save.lastDay!==today){
    var yest=new Date(Date.now()-864e5).toDateString();
    save.streak=(save.lastDay===yest)?(save.streak||0)+1:1;
  }
  save.lastDay=today;
}
function persist(){
  save.bestArea=Math.max(save.bestArea||0,myCellCount()*CFG.areaFactor);
  try{localStorage.setItem(SAVE_KEY,JSON.stringify(save));}catch(e){}
}
function myCellCount(){return Object.keys(save.cells).length;}

/* ====== 地理网格 ======
 * 把经纬度映射到以米为单位的全球网格（用 Web Mercator 近似，小范围内足够精确）
 * cellKey = "gx,gy"，gx=floor(east/20), gy=floor(north/20)
 */
function latlngToCell(lat,lng){
  /* 以起点为原点的本地米制坐标（首次调用初始化） */
  if(!ORIGIN){
    ORIGIN={lat:lat,lng:lng,
      mPerLat:111320, /* 米/纬度 */
      mPerLng:111320*Math.cos(lat*Math.PI/180)};
  }
  var north=(lat-ORIGIN.lat)*ORIGIN.mPerLat;
  var east=(lng-ORIGIN.lng)*ORIGIN.mPerLng;
  return {
    gx:Math.floor(east/CFG.cellMeters),
    gy:Math.floor(north/CFG.cellMeters),
    x:east, y:north
  };
}
var ORIGIN=null;
function cellCenterLatLng(gx,gy){
  return {
    lat:ORIGIN.lat+(gy*CFG.cellMeters+CFG.cellMeters/2)/ORIGIN.mPerLat,
    lng:ORIGIN.lng+(gx*CFG.cellMeters+CFG.cellMeters/2)/ORIGIN.mPerLng
  };
}
/* Haversine 距离（米）*/
function distM(a,b){
  var R=6371000;
  var dLat=(b.lat-a.lat)*Math.PI/180;
  var dLng=(b.lng-a.lng)*Math.PI/180;
  var la=a.lat*Math.PI/180,lb=b.lat*Math.PI/180;
  var h=Math.sin(dLat/2)*Math.sin(dLat/2)+Math.cos(la)*Math.cos(lb)*Math.sin(dLng/2)*Math.sin(dLng/2);
  return 2*R*Math.asin(Math.sqrt(h));
}
/* 轨迹总长（米）*/
function traceLength(){
  var d=0;
  for(var i=1;i<trace.length;i++)d+=distM(trace[i-1],trace[i]);
  return d;
}

/* ====== 圈地核心算法 ====== */
/* 1. 轨迹转本地米制多边形
 * 2. 找自交环（KYRO: 跑一圈，环内归你）
 * 3. 环内所有 20m 格子 → save.cells
 * 4. 开放轨迹也划窄条（走过的路是你的）
 */
function claimTrace(){
  if(trace.length<8){
    toast('轨迹太短，继续跑');
    return {gained:0,stolen:0,stolenFrom:{}};
  }
  var pts=trace.map(function(p){return latlngToCell(p.lat,p.lng);});
  var gained=0,stolen=0,stolenFrom={};

  /* 找环 */
  var loop=findLoopMeters(pts);
  var poly=null;
  if(loop){
    var rawPoly=pts.slice(loop.i,loop.j+1);
    if(polyLengthMeters(rawPoly)>=CFG.minLoopMeters&&polyAreaMeters(rawPoly)>=200){
      poly=rawPoly;
    }
  }
  /* 【开放路线自动闭合】弧线/折线没画完整环：首尾虚拟连线成环 */
  if(!poly&&pts.length>=15){
    var startPt=pts[0],endPt=pts[pts.length-1];
    var totalLen=polyLengthMeters(pts);
    var direct=Math.hypot(endPt.x-startPt.x,endPt.y-startPt.y);
    if(totalLen>=150&&direct/totalLen<0.85){
      var autoPoly=pts.concat([startPt]);
      if(polyAreaMeters(autoPoly)>=400){
        poly=autoPoly;
      }
    }
  }
  if(poly){
      /* 包围盒 */
      var minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9;
      poly.forEach(function(p){
        minX=Math.min(minX,p.x);maxX=Math.max(maxX,p.x);
        minY=Math.min(minY,p.y);maxY=Math.max(maxY,p.y);
      });
      var gx0=Math.floor(minX/CFG.cellMeters),gx1=Math.floor(maxX/CFG.cellMeters);
      var gy0=Math.floor(minY/CFG.cellMeters),gy1=Math.floor(maxY/CFG.cellMeters);
      for(var gy=gy0;gy<=gy1;gy++){
        for(var gx=gx0;gx<=gx1;gx++){
          var cx=gx*CFG.cellMeters+CFG.cellMeters/2;
          var cy=gy*CFG.cellMeters+CFG.cellMeters/2;
          if(pointInPolyXY(cx,cy,poly)){
            var key=gx+','+gy;
            var owner=save.rivalCells[key];
            if(owner){
              delete save.rivalCells[key];
              save.cells[key]=1;
              gained++;stolen++;
              stolenFrom[owner]=(stolenFrom[owner]||0)+1;
            } else if(!save.cells[key]){
              save.cells[key]=1;
              gained++;
            }
          }
        }
      }
  } else {
    /* 纯开放路线(直线/原地):窄条 */
    gained=claimStrip(pts);
  }
  return {gained:gained,stolen:stolen,stolenFrom:stolenFrom};
}
/* 鞋带公式求多边形面积（平方米） */
function polyAreaMeters(pts){
  var s=0;
  for(var i=0,j=pts.length-1;i<pts.length;j=i++){
    s+=(pts[j].x*pts[i].y)-(pts[i].x*pts[j].y);
  }
  return Math.abs(s/2);
}
function claimStrip(pts){
  var gained=0;
  pts.forEach(function(p){
    var gx=Math.floor(p.x/CFG.cellMeters),gy=Math.floor(p.y/CFG.cellMeters);
    var key=gx+','+gy;
    if(save.rivalCells[key])delete save.rivalCells[key];
    if(!save.cells[key]){save.cells[key]=1;gained++;}
  });
  return gained;
}
function polyLengthMeters(pts){
  var d=0;
  for(var i=1;i<pts.length;i++){
    d+=Math.sqrt(Math.pow(pts[i].x-pts[i-1].x,2)+Math.pow(pts[i].y-pts[i-1].y,2));
  }
  return d;
}
function findLoopMeters(pts){
  var n=pts.length;
  if(n<10)return null;
  /* A: 闭合环——尾部接近轨迹上任意前点（含回到起点，GPS 跑步常态） */
  var tail=pts[n-1];
  for(var k=0;k<n-8;k++){
    var d=Math.hypot(pts[k].x-tail.x,pts[k].y-tail.y);
    if(d<30){
      var poly=pts.slice(k,n-1);
      if(polyLengthMeters(poly)>=CFG.minLoopMeters)return {i:k,j:n-2};
    }
  }
  /* B: 自交环——线段严格相交 */
  for(var i=0;i<n-8;i++){
    for(var j=n-1;j>i+6;j--){
      if(segX(pts[i],pts[i+1],pts[j-1],pts[j])){
        var poly2=pts.slice(i,j+1);
        if(polyLengthMeters(poly2)>=CFG.minLoopMeters)return {i:i,j:j};
        break;
      }
    }
  }
  return null;
}
function segX(a,b,c,d){
  function ccw(x1,y1,x2,y2,x3,y3){return (x3-x1)*(y2-y1)-(y3-y1)*(x2-x1);}
  return ccw(a.x,a.y,b.x,b.y,c.x,c.y)*ccw(a.x,a.y,b.x,b.y,d.x,d.y)<0
      && ccw(c.x,c.y,d.x,d.y,a.x,a.y)*ccw(c.x,c.y,d.x,d.y,b.x,b.y)<0;
}
function pointInPolyXY(x,y,pts){
  var inside=false,n=pts.length;
  for(var i=0,j=n-1;i<n;j=i++){
    var xi=pts[i].x,yi=pts[i].y,xj=pts[j].x,yj=pts[j].y;
    if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/(yj-yi)+xi))inside=!inside;
  }
  return inside;
}

/* ====== Leaflet 地图 ====== */
var map=null, myMarker=null, traceLine=null, myLayer=null, rivalLayers={}, loopPreview=null;
function initMap(){
  /* 地图缩放动画关闭（iOS Safari 上 zoom 动画+滤镜会黑屏） */
  map=L.map('map',{zoomControl:false,attributionControl:false,zoomAnimation:false,fadeAnimation:false});
  L.control.zoom({position:'topright'}).addTo(map);
  /* 容器尺寸校正：弹窗/布局变化后重算（否则瓦片黑屏） */
  setTimeout(function(){map.invalidateSize();},100);
  setTimeout(function(){map.invalidateSize();},600);
  setTimeout(function(){map.invalidateSize();},1500);
  window.addEventListener('resize',function(){if(map)map.invalidateSize();});
  /* 高德暗色系瓦片（国内快，无 key）。style=8 是标准图，滤镜压暗适配深色 UI。
     加 errorTileUrl 兜底 + 备用瓦片源 */
  /* 高德暗色系瓦片（国内快，无 key）。referrerPolicy 防 CDN 拦截 */
  var mainTiles=L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',{
    maxZoom:17,maxNativeZoom:17,subdomains:'1234',
    className:'amap-dark',
    referrerPolicy:'no-referrer',
    errorTileUrl:'data:image/gif;base64,R0lGODlhAQABAIAAAP7//wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw=='
  }).addTo(map);
  /* 瓦片多级容灾：主源失败→腾讯→再失败提示 */
  var tileOK=false;
  mainTiles.on('tileload',function(){tileOK=true;});
  setTimeout(function(){
    if(tileOK)return;
    /* 高德失败,切腾讯 */
    map.removeLayer(mainTiles);
    var txTiles=L.tileLayer('https://rt{s}.map.gtimg.com/re?pid=2&style=2&x={x}&y={y}&z={z}',{
      maxZoom:17,maxNativeZoom:17,subdomains:'0123',className:'amap-dark',
      referrerPolicy:'no-referrer',
      errorTileUrl:'data:image/gif;base64,R0lGODlhAQABAIAAAP7//wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw=='
    }).addTo(map);
    toast('已切换备用地图源');
    var txOK=false;
    txTiles.on('tileload',function(){txOK=true;});
    setTimeout(function(){
      if(!txOK){
        map.removeLayer(txTiles);
        toast('地图加载受限,但 GPS 记录不受影响');
      }
    },6000);
  },5000);
  map.setView([39.9042,116.407],16);  /* 默认北京，定位后自动跳到你脚下 */
  myLayer=L.layerGroup().addTo(map);
}
function drawCell(gx,gy,style,layer){
  var c1=cellToLatLng(gx,gy);
  var c2=cellToLatLng(gx+1,gy+1);
  L.rectangle([[c1.lat,c1.lng],[c2.lat,c2.lng]],style).addTo(layer);
}
function cellToLatLng(gx,gy){
  var lat=ORIGIN.lat+gy*CFG.cellMeters/ORIGIN.mPerLat;
  var lng=ORIGIN.lng+gx*CFG.cellMeters/ORIGIN.mPerLng;
  var g=wgs2gcj(lat,lng);
  return {lat:g.lat,lng:g.lng};
}
/* 历史轨迹层:主地图显示所有跑过的路线(淡金细线) */
var histLayer=null;
function renderHistoryTraces(){
  if(!map)return;
  if(!histLayer){
    histLayer=L.layerGroup().addTo(map);
  }
  histLayer.clearLayers();
  (save.history||[]).forEach(function(h,i){
    if(!h.trace||h.trace.length<2)return;
    var ll=h.trace.map(function(p){var g=wgs2gcj(p[0],p[1]);return [g.lat,g.lng];});
    L.polyline(ll,{
      color:'#ffd166',
      weight:i===0?2.5:1.5,
      opacity:i===0?.6:.28
    }).addTo(histLayer);
  });
}
function renderMyCells(){
  if(!myLayer)return;
  myLayer.clearLayers();
  var keys=Object.keys(save.cells);
  if(!keys.length)return;
  var style={color:ME.color,weight:1,fillColor:ME.body,fillOpacity:.75};
  var shown=0;
  for(var i=0;i<keys.length && shown<4000;i++){
    var parts=keys[i].split(',');
    drawCell(+parts[0],+parts[1],style,myLayer);
    shown++;
  }
}
function renderRivals(){
  var keys=Object.keys(save.rivalCells);
  if(!keys.length){
    /* 演示模式：在起点周围生成对手地盘 */
    if(mode==='demo'&&ORIGIN)seedRivalNearby();
    return;
  }
  Object.keys(rivalLayers).forEach(function(k){map.removeLayer(rivalLayers[k]);});
  rivalLayers={};
  RIVALS.forEach(function(r,i){
    rivalLayers[i]=L.layerGroup().addTo(map);
  });
  keys.forEach(function(key){
    var owner=save.rivalCells[key];
    var ri=owner-1;
    var parts=key.split(',');
    drawCell(+parts[0],+parts[1],{color:RIVALS[ri].color,weight:1,fillColor:RIVALS[ri].body,fillOpacity:.7},rivalLayers[ri]);
  });
}
function seedRivalNearby(){
  /* 在你周围 200~500m 生成 3 个对手领地块 */
  if(!ORIGIN)return;
  [0,1,2].forEach(function(k){
    var ang=Math.random()*Math.PI*2;
    var dist=200+Math.random()*300;
    var gx=Math.floor(Math.cos(ang)*dist/CFG.cellMeters);
    var gy=Math.floor(Math.sin(ang)*dist/CFG.cellMeters);
    var r=3+Math.floor(Math.random()*3);
    var owner=(k%RIVALS.length)+1;
    for(var dy=-r;dy<=r;dy++)for(var dx=-r;dx<=r;dx++){
      if(dx*dx+dy*dy<=r*r){
        var key=(gx+dx)+','+(gy+dy);
        if(!save.cells[key])save.rivalCells[key]=owner;
      }
    }
  });
  renderRivals();
  renderMyCells();
}

/* ====== 轨迹显示（WGS→GCJ 转换以对齐高德底图）====== */
function renderTrace(){
  if(!traceLine){
    traceLine=L.polyline([],{color:'#ff5c5c',weight:5,opacity:.95}).addTo(map);
  }
  var dispTrace=trace.map(function(p){var g=wgs2gcj(p.lat,p.lng);return [g.lat,g.lng];});
  traceLine.setLatLngs(dispTrace);
  /* 环预览 */
  if(loopPreview){map.removeLayer(loopPreview);loopPreview=null;}
  if(trace.length>10&&tracking){
    var pts=trace.map(function(p){return latlngToCell(p.lat,p.lng);});
    var lp=findLoopMeters(pts);
    if(lp){
      var polyM=pts.slice(lp.i,lp.j+1);
      var latlngs=polyM.map(function(p){
        var g=wgs2gcj(ORIGIN.lat+p.y/ORIGIN.mPerLat,ORIGIN.lng+p.x/ORIGIN.mPerLng);
        return [g.lat,g.lng];
      });
      loopPreview=L.polygon(latlngs,{color:ME.color,fillColor:ME.color,fillOpacity:.2,weight:2,dashArray:'6,6'}).addTo(map);
    }
  }
}

/* ====== GPS 模式 ====== */
function startGPS(){
  if(!navigator.geolocation){
    toast('此浏览器不支持定位，用演示模式');
    return;
  }
  $('acc').style.display='block';
  $('acc').textContent='请求定位…';
  watchId=navigator.geolocation.watchPosition(onPos,onPosErr,{
    enableHighAccuracy:true,maximumAge:0,timeout:30000
  });
}
/* ====== GPS 心跳监测：帮助诊断「定位不动」====== */
var gpsLog=[];
function logGPS(msg){
  gpsLog.push(new Date().toLocaleTimeString()+' '+msg);
  if(gpsLog.length>30)gpsLog.shift();
  if(window.__diagPanel){
    window.__diagPanel.textContent=gpsLog.slice(-8).join('\n');
  }
}
function showGPSTick(dist){
  /* 每次收到 GPS 更新闪一下指示灯，证明接收活着 */
  var el=$('gpsTick');
  if(!el){
    el=document.createElement('div');
    el.id='gpsTick';
    el.style.cssText='position:fixed;left:8px;top:176px;z-index:1500;font-size:10px;color:#4dd0a4;background:rgba(16,20,28,.85);padding:4px 8px;border-radius:8px;pointer-events:none;transition:opacity .3s;';
    document.body.appendChild(el);
    window.__diagPanel=document.createElement('pre');
    window.__diagPanel.style.cssText='position:fixed;left:8px;top:200px;z-index:1500;font-size:9px;color:#7a8199;background:rgba(16,20,28,.85);padding:6px 8px;border-radius:8px;max-width:70vw;pointer-events:none;white-space:pre-line;line-height:1.5;';
    document.body.appendChild(window.__diagPanel);
  }
  el.textContent='📡 GPS 更新'+(dist>0?' +'+dist+'m':'');
  el.style.opacity='1';
  clearTimeout(el._t);
  el._t=setTimeout(function(){el.style.opacity='0.25';},3000);
}

function onPos(pos){
  var c=pos.coords;
  $('acc').textContent='±'+Math.round(c.accuracy)+'m';
  $('acc').classList.toggle('bad',c.accuracy>50);
  /* 显示坐标转 GCJ-02（高德底图），存档坐标保持 WGS-84 原始值 */
  var disp=wgs2gcj(c.latitude,c.longitude);
  if(!tracking){
    if(!ORIGIN)latlngToCell(c.latitude,c.longitude);
    startPos={lat:c.latitude,lng:c.longitude};
    map.setView([disp.lat,disp.lng],17);
    placeMarker(disp.lat,disp.lng);
    return;
  }
  var last=trace[trace.length-1];
  if(last){
    var d=distM(last,{lat:c.latitude,lng:c.longitude});
    /* 用 Date.now() 代替 pos.timestamp（iOS Safari 的 timestamp 可能是相对时间，导致速度误判丢弃所有点） */
    var nowMs=Date.now();
    var dt=(nowMs-(last._t||0))/1000;
    /* 批量回调去重：1 秒内的多个回调只取最后一个（设备会缓冲堆积） */
    if(dt<1&&trace.length>2){
      trace[trace.length-1]={lat:c.latitude,lng:c.longitude,_t:nowMs};
      return;
    }
    /* GPS 抖动过滤：移动量小于定位精度的 1.2 倍视为抖动，不记录（±35m 精度下静止会漂 20-40m） */
    var accM=c.accuracy||25;
    if(d<accM*1.2&&d<45){
      return; /* 抖动，丢弃 */
    }
    if(dt>0.5&&d/dt>CFG.gpsMaxSpeed){
      logGPS('丢弃:速度'+(d/dt).toFixed(1)+'m/s');
      return; /* 速度作弊丢弃 */
    }
    if(d>CFG.gpsJumpMeters&&dt<10&&d/dt>50){
      logGPS('丢弃:瞬移'+Math.round(d)+'m');
      return;  /* 真瞬移：10秒内跳60m+且速度>50m/s(180km/h) */
    }
    if(d<CFG.strokeMinMeters&&trace.length>2){
      trace[trace.length-1]={lat:c.latitude,lng:c.longitude,_t:nowMs};
      renderTrace();
      showGPSTick(d);
      return;
    }
  }
  var pt={lat:c.latitude,lng:c.longitude,_t:Date.now()};
  /* 坐标静止检测（室内 WiFi 定位会固定坐标） */
  if(last){
    var dTotal=distM(trace[0],{lat:c.latitude,lng:c.longitude});
    if(trace.length>=4&&dTotal<1.5){
      window.__staticGPS=(window.__staticGPS||0)+1;
      if(window.__staticGPS===4){
        toast('GPS 坐标没变化（室内 WiFi 定位常见）。走到户外空旷处，坐标才会更新');
      }
    }
  }
  var firstPoint=!ORIGIN;
  if(firstPoint)latlngToCell(pt.lat,pt.lng);
  /* 首次定位成功后，启动本地多人模拟（对手实时跑动） */
  if(firstPoint&&typeof simInit==='function'){
    try{simInit();renderRivals();}catch(e){}
  }
  trace.push(pt);
  logGPS('记录点#'+trace.length+' (移动'+(last?Math.round(d):0)+'m)');
  showGPSTick(last?Math.round(d):0);
  /* 崩溃保护:每5个点自动保存会话 */
  if(trace.length%5===0)saveSession();
  /* 刚开始跑或首次拿到定位：把地图对准自己 */
  if(trace.length<=2){
    map.setView([disp.lat,disp.lng],17);
  }else{
    map.panTo([disp.lat,disp.lng],{animate:true});
  }
  placeMarker(disp.lat,disp.lng);
  renderTrace();
  updateHUD();
}
function onPosErr(err){
  $('acc').textContent='定位失败';
  $('acc').classList.add('bad');
  var msgs={
    1:'定位权限被拒绝！ iPhone:设置→隐私与安全性→定位服务→[微信/Safari]→允许。改完回到这里，会自动重试',
    2:'定位暂不可用（弱信号），走出空旷处或稍等',
    3:'定位超时，正在重试…'
  };
  toast(msgs[err.code]||'定位出错，重试中');
  /* 定位失败自动重试：权限开启后无需刷新 */
  if(err.code===1){
    setTimeout(function(){
      if(watchId){navigator.geolocation.clearWatch(watchId);watchId=null;}
      startGPS();
    },6000);
  }
}
function placeMarker(lat,lng){
  if(myMarker)map.removeLayer(myMarker);
  myMarker=L.circleMarker([lat,lng],{radius:8,color:'#fff',weight:3,fillColor:ME.color,fillOpacity:1}).addTo(map);
}

/* ====== Demo 模式：点击画轨迹 ====== */
var demoDrawing=false;
function enableDemo(){
  map.on('mousedown',demoDown);
  map.on('mousemove',demoMove);
  map.on('mouseup',demoUp);
  /* 触屏事件(手机上 Leaflet 不一定转发,显式绑定) */
  map.on('touchstart',demoDown);
  map.on('touchmove',demoMove);
  map.on('touchend',demoUp);
  /* 防止拖动地图时滚动页面 */
  var cv=document.getElementById('map');
  cv.addEventListener('touchmove',function(ev){if(demoDrawing)ev.preventDefault();},{passive:false});
}
function demoDown(e){
  if(!tracking)return;
  demoDrawing=true;
  ORIGIN=null;
  var p={lat:e.latlng.lat,lng:e.latlng.lng,_t:Date.now()};
  latlngToCell(p.lat,p.lng);
  trace=[p];
  map.dragging.disable();
}
function demoMove(e){
  if(!demoDrawing)return;
  var last=trace[trace.length-1];
  var d=distM(last,e.latlng);
  if(d>3){
    trace.push({lat:e.latlng.lat,lng:e.latlng.lng,_t:Date.now()});
    if(trace.length>600)trace.shift();
    renderTrace();
    updateHUD();
  }
}
function demoUp(){
  if(!demoDrawing)return;
  demoDrawing=false;
  map.dragging.enable();
}

/* ====== 主流程 ====== */
function startRun(){
  if(mode==='gps'){
    tracking=true;
    trace=[];
    startedAt=Date.now();
    sessionGain=0;sessionSteal=0;sessionLost=0;
    keepScreenAwake();
    $('stGain').textContent='0格';
    $('mainBtn').textContent='结束圈地';
    $('mainBtn').classList.add('run');
    $('stateTxt').innerHTML='<b class="warn">● 记录中</b> 绕一圈回环圈地 · 切出App回来轨迹不丢';
    banner('开跑！围成环就是你的地','🏃');
    beep(520,.12,'triangle',.08);
    if(!watchId)startGPS();
  } else if(mode==='demo'){
    tracking=true;
    trace=[];
    startedAt=Date.now();
    $('mainBtn').textContent='结算圈地';
    $('mainBtn').classList.add('run');
    $('stateTxt').innerHTML='<b>按住地图拖动</b>画轨迹 · 绕出环后松开自动结算';
    banner('演示模式：拖动画出跑步路线','🖱️');
    map.setView(map.getCenter(),17);
  }
}
function endRun(){
  if(!tracking)return;
  tracking=false;
  /* 立即停止 GPS 追加（防止结算后迟到的新点污染数据） */
  if(watchId){navigator.geolocation.clearWatch(watchId);watchId=null;}
  var result=claimTrace();
  /* 挑战模式进度上报(当前总格数即进度) */
  if(typeof challengeProgress==='function'&&typeof CH!=='undefined'&&CH.active){
    challengeProgress(myCellCount());
  }
  sessionGain=result.gained;
  sessionSteal=result.stolen;
  renderMyCells();
  renderRivals();
  renderHistoryTraces();
  var runDistKm=traceLength()/1000;
  /* 只要真实跑了(>0.1km)就存历史——没圈到地也要有路线记录 */
  if(runDistKm>0.1){
    save.runs++;
    save.totalKm=(save.totalKm||0)+runDistKm;
    save.grabbed=(save.grabbed||0)+result.stolen;
    /* 存入历史(最近7次,轨迹降采样防存档膨胀) */
    var histTrace=trace.filter(function(p,i){return i%3===0;}).map(function(p){return [p.lat,p.lng];});
    save.history.unshift({
      day:new Date().toLocaleDateString(),
      time:new Date().toTimeString().slice(0,5),
      dist:+runDistKm.toFixed(2),
      gained:result.gained,
      stolen:result.stolen,
      trace:histTrace.slice(0,250)
    });
    if(save.history.length>7)save.history.pop();
    persist();
    var names=Object.keys(result.stolenFrom).map(function(o){return RIVALS[o-1]?RIVALS[o-1].name:'对手';});
    if(result.stolen>0){
      banner('圈地 +'+result.gained+' 格！\n抢了'+names.join('、')+result.stolen+'格','🏆');
      beep(660,.2,'triangle',.1,1320);
    }else{
      banner('圈地 +'+result.gained+' 格','🎉');
      beep(440,.16,'triangle',.09,880);
    }
  }else{
    toast('这块已经是你的了');
  }
  /* 轨迹保留展示（结算后 10 秒再淡出，让用户看到自己跑的路线） */
  if(loopPreview){map.removeLayer(loopPreview);loopPreview=null;}
  if(traceLine){
    traceLine.setStyle({color:'#ff7854',opacity:.85});
    var keepLine=traceLine;
    setTimeout(function(){
      try{keepLine.setStyle({opacity:.0});}catch(e){}
      setTimeout(function(){try{map.removeLayer(keepLine);}catch(e){} traceLine=null;},2000);
    },10000);
  }
  if(mode==='demo'){demoShowEnd(result);}
  else{showEnd(result);}
  $('mainBtn').textContent=mode==='demo'?'再画一条':'开始跑步';
  $('mainBtn').classList.remove('run');
  $('stateTxt').innerHTML='选择模式开始 · <b>围成环</b>松手即圈地';
  updateHUD();
  /* 成就检查与解锁展示 */
  if(typeof checkAchievements==='function'&&typeof ACHIEVEMENTS!=='undefined'){
    var newly=checkAchievements(runDistKm,result.gained,result.stolen);
    if(newly.length){
      persist();
      if(typeof showAchievements==='function')showAchievements(newly);
    }
  }
  /* 对手反切 */
  if(result.gained>0)setTimeout(rivalCounterattack,2500+Math.random()*2500);
}
function showEnd(result){
  $('eDist').textContent=(traceLength()/1000).toFixed(2)+' km';
  var sec=Math.floor((Date.now()-startedAt)/1000);
  $('eTime').textContent=Math.floor(sec/60)+':'+('0'+sec%60).slice(-2);
  $('eGain').textContent='+'+result.gained+' 格';
  $('eSteal').textContent=result.stolen+' 格';
  $('eLost').textContent=sessionLost+' 格';
  $('eArea').textContent=(myCellCount()*CFG.areaFactor).toFixed(3)+' km²';
  $('stGain').textContent=result.gained+'格';
  $('endTag').textContent=result.stolen>0?('抢了 '+result.stolen+' 格别人的地！'):'跑出来的地图才是你的';
  $('endOv').classList.add('show');
}
function demoShowEnd(r){showEnd(r);}

/* 对手反切 */
function rivalCounterattack(){
  if(myCellCount()<10)return;
  var n=2+Math.floor(Math.random()*5);
  var keys=Object.keys(save.cells);
  var took=0;
  var attacker=1+Math.floor(Math.random()*RIVALS.length);
  for(var i=0;i<n*3&&took<n;i++){
    var key=keys[Math.floor(Math.random()*keys.length)];
    if(!key)continue;
    /* 只切边缘格（至少一个邻居不是自己） */
    var parts=key.split(',');
    var gx=+parts[0],gy=+parts[1];
    var edge=false;
    [[0,1],[0,-1],[1,0],[-1,0]].forEach(function(d){
      var nk=(gx+d[0])+','+(gy+d[1]);
      if(!save.cells[nk])edge=true;
    });
    if(edge){
      delete save.cells[key];
      save.rivalCells[key]=attacker;
      took++;
    }
  }
  if(took>0){
    sessionLost+=took;
    persist();
    renderMyCells();
    renderRivals();
    banner(RIVALS[attacker-1].name+' 切走了你 '+took+' 格！','⚔️');
    beep(180,.3,'sawtooth',.08,90);
  }
}

/* ====== HUD ====== */
function updateHUD(){
  $('myArea').textContent=(myCellCount()*CFG.areaFactor).toFixed(3);
  $('stDist').textContent=(traceLength()/1000).toFixed(2)+'km';
  var sec=Math.floor((Date.now()-startedAt)/1000);
  if(startedAt>0&&tracking){
    $('stTime').textContent=Math.floor(sec/60)+':'+('0'+sec%60).slice(-2);
  }
}
setInterval(function(){
  if(tracking){
    updateHUD();
    if(typeof simTick==='function')simTick(1);
    if(typeof simChat==='function')simChat(1);
  }
},1000);
function banner(txt,emoji){
  var b=$('banner');
  b.textContent=(emoji?emoji+' ':'')+txt;
  b.classList.remove('pop');void b.offsetWidth;b.classList.add('pop');
}
function toast(msg){
  var t=$('toast');t.textContent=msg;t.classList.add('show');
  clearTimeout(t._tm);t._tm=setTimeout(function(){t.classList.remove('show');},2000);
}
/* ====== 音效 ====== */
var AC=null;
function audio(){if(!AC){try{AC=new (window.AudioContext||window.webkitAudioContext)();}catch(e){}}return AC;}
function beep(f,d,t,v,s){
  var ac=audio();if(!ac)return;
  var o=ac.createOscillator(),g=ac.createGain();
  o.type=t||'sine';o.frequency.value=f;
  if(s)o.frequency.exponentialRampToValueAtTime(s,ac.currentTime+d);
  g.gain.value=v||.06;
  g.gain.exponentialRampToValueAtTime(.001,ac.currentTime+d);
  o.connect(g);g.connect(ac.destination);o.start();o.stop(ac.currentTime+d);
}

/* ====== 按钮绑定(主菜单流程) ====== */
function enterGame(m){
  mode=m;
  $('menuOv').classList.remove('show');
  audio();
  if(!map)initMap();
  renderMyCells();
  renderHistoryTraces();
  renderRivals();
  if(mode==='gps'){startGPS();setTimeout(startRun,800);}
  else{enableDemo();startRun();}
  refreshMenuStats();
}
$('mStartRun').onclick=function(){enterGame('gps');};
/* 挑战列表渲染 */
function renderChallengeList(){
  if(typeof CHALLENGES==='undefined')return;
  var list=$('challengeList');
  if(!list)return;
  list.innerHTML='';
  var unlocked=save.chUnlocked||1;
  CHALLENGES.forEach(function(ch,i){
    var open=i<unlocked;
    var d=document.createElement('div');
    d.className='ch-item'+(open?'':' locked');
    d.innerHTML='<span class="ci">'+(open?ch.icon:'🔒')+'</span>'+
      '<span class="cn">'+ch.name+'<small>'+ch.desc+'</small></span>'+
      '<span class="cb">'+(open?(ch.time+'s · '+ch.target+'格'):'通关解锁')+'</span>';
    if(open)d.onclick=function(){startChallenge(i);};
    list.appendChild(d);
  });
}
renderChallengeList();
$('mProfile').onclick=function(){showProfile();};
$('pfRename').onclick=function(){
  var n=prompt('你的跑者名字（2-8字）：',profile.name);
  if(n&&n.trim().length>=2&&n.trim().length<=8){
    profile.name=n.trim();
    saveProfile();
    $('myName').textContent=profile.name;
    $('mProfileName').textContent=profile.name;
    refreshProfile();
    toast('已改名：'+profile.name);
  }
};
$('pfClose').onclick=function(){$('profileOv').classList.remove('show');};
function showProfile(){
  refreshProfile();
  $('profileOv').classList.add('show');
}
function refreshProfile(){
  if(!profile)return;
  $('pfName').textContent=profile.name;
  $('pfUid').textContent=profile.uid;
  $('pfArea').textContent=(myCellCount()*CFG.areaFactor).toFixed(3)+' km²';
  $('pfRuns').textContent=save.runs||0;
  $('pfStreak').textContent=save.streak||0;
  $('pfGrab').textContent=(save.grabbed||0)+' 格';
  /* 成就墙 */
  if(typeof ACHIEVEMENTS!=='undefined'){
    $('pfAchCount').textContent=achievedCount()+'/'+ACHIEVEMENTS.length;
    var wall=$('pfAch');
    wall.innerHTML='';
    ACHIEVEMENTS.forEach(function(a){
      var got=save.achieved&&save.achieved[a.id];
      var d=document.createElement('div');
      d.style.cssText='text-align:center;padding:8px 2px;border-radius:10px;background:'+(got?'rgba(255,209,102,.1)':'rgba(255,255,255,.03)')+';'+(got?'':'opacity:.4;');
      d.innerHTML='<div style="font-size:22px;">'+(got?a.icon:'🔒')+'</div>'+
        '<div style="font-size:9px;color:'+(got?'var(--gold)':'var(--dim)')+';margin-top:2px;">'+a.name+'</div>';
      d.title=a.desc;
      wall.appendChild(d);
    });
  }
  /* 历史列表 */
  var hist=$('pfHistory');
  if(hist){
    hist.innerHTML='';
    var h=(save.history||[]);
    if(!h.length){
      hist.innerHTML='<div style="font-size:12px;color:var(--dim);text-align:center;padding:10px;">还没有跑步记录，出门跑一圈吧</div>';
    }else{
      h.forEach(function(r,i){
        var d=document.createElement('div');
        d.style.cssText='display:flex;justify-content:space-between;align-items:center;font-size:12px;padding:8px 6px;color:var(--dim);border-bottom:1px solid rgba(255,255,255,.06);cursor:pointer;';
        d.innerHTML='<span style="color:var(--txt);">'+r.day+' '+r.time+'</span>'+
          '<span>'+r.dist+'km · <b style="color:var(--gold);">+'+r.gained+'格</b>'+(r.stolen>0?' · 抢'+r.stolen:'')+'</span>'+
          '<span style="color:var(--cyan);">路线图 ▸</span>';
        d.onclick=function(){showRunMap(i);};
        hist.appendChild(d);
      });
    }
  }
}
/* 单次路线回放 */
var rmMap=null,rmTraceLine=null,rmLayer=null;
function showRunMap(idx){
  var r=(save.history||[])[idx];
  if(!r||!r.trace||r.trace.length<2){toast('这次没有轨迹数据');return;}
  $('rmTitle').textContent=r.day+' 的跑步';
  $('rmSub').textContent=r.dist+'km · 圈地 +'+r.gained+'格'+(r.stolen>0?' · 抢了'+r.stolen+'格':'');
  $('runMapOv').classList.add('show');
  $('profileOv').classList.remove('show');
  setTimeout(function(){
    if(!rmMap){
      rmMap=L.map('rmMap',{zoomControl:false,attributionControl:false,zoomAnimation:false,fadeAnimation:false});
      L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',{
        maxZoom:17,maxNativeZoom:17,subdomains:'1234',className:'amap-dark',referrerPolicy:'no-referrer'
      }).addTo(rmMap);
      rmTraceLine=L.polyline([],{color:'#4de3ff',weight:4,opacity:.95}).addTo(rmMap);
    }
    rmMap.invalidateSize();
    var ll=r.trace.map(function(p){var g=wgs2gcj(p[0],p[1]);return [g.lat,g.lng];});
    rmTraceLine.setLatLngs(ll);
    rmMap.fitBounds(ll,{padding:[20,20]});
  },250);
}
$('rmClose').onclick=function(){
  $('runMapOv').classList.remove('show');
  $('profileOv').classList.add('show');
};
function refreshMenuStats(){
  $('msArea').textContent=(myCellCount()*CFG.areaFactor).toFixed(3);
  $('msRuns').textContent=save.runs||0;
  $('msStreak').textContent=save.streak||0;
  $('mUid').textContent=profile?profile.uid:'—';
  $('mProfileName').textContent=profile?profile.name:'跑者';
  $('myName').textContent=profile?profile.name:'跑者';
}
/* 结算后回主菜单(而不是直接回到地图) */
/* 分享战报 */
$('shareBtn').onclick=function(){
  if(typeof makeShareCard!=='function')return;
  var lastResult={gained:sessionGain,stolen:sessionSteal};
  try{
    var cv=makeShareCard(lastResult);
    var img=$('shareImg');
    img.src=cv.toDataURL('image/png');
    $('shareOv').classList.add('show');
  }catch(e){
    toast('生成战报失败:'+e.message);
  }
};
$('shareClose').onclick=function(){$('shareOv').classList.remove('show');};
$('againBtn').onclick=function(){
  $('endOv').classList.remove('show');
  refreshMenuStats();
  $('menuOv').classList.add('show');
};
$('mainBtn').onclick=function(){
  if(tracking){
    /* 防口袋误触：长按 1.2 秒才结束 */
    if(this._holdTm)return;
    var btn=this;
    btn.textContent='再按住1秒确认';
    this._holdTm=setTimeout(function(){
      btn._holdTm=null;
      endRun();
    },1200);
    btn._cancelHold=function(){
      clearTimeout(btn._holdTm);
      btn._holdTm=null;
      btn.textContent='结束圈地';
      btn.removeEventListener('pointerleave',btn._cancelHold);
    };
    btn.addEventListener('pointerleave',btn._cancelHold);
  }
  else startRun();
};

/* 微信检测：进入时提示换浏览器 */
(function(){
  if(isWeChatWebView&&isWeChatWebView()){
    var tip=document.createElement('div');
    tip.style.cssText='position:fixed;top:0;left:0;right:0;z-index:3000;background:#c62828;color:#fff;font-size:12px;padding:10px 14px;line-height:1.6;text-align:center;';
    tip.innerHTML='⚠️ 正在微信内置浏览器中，GPS 和地图可能失效。<b>请点右上角 ⋯ → 选择「在 Safari/浏览器中打开」</b>，再重新进入本页。';
    document.body.appendChild(tip);
  }
})();

/* 预加载存档 */
/* 用户档案加载（sim.js 的 loadProfile 提供唯一 ID） */
if(typeof loadProfile==='function'){
  loadProfile();
  /* 顶栏显示名字，点击改名 */
  var nameEl=document.getElementById('myName');
  if(nameEl){
    nameEl.textContent=profile.name;
    nameEl.title='ID: '+profile.uid+'（点击改名）';
    nameEl.onclick=function(){
      var n=prompt('你的跑者名字（2-8字）：',profile.name);
      if(n&&n.trim().length>=2&&n.trim().length<=8){
        profile.name=n.trim();
        saveProfile();
        nameEl.textContent=profile.name;
        toast('已改名：'+profile.name+'（ID: '+profile.uid+'）');
      }
    };
  }
}
loadSave();
/* 主菜单初始化 */
if(typeof refreshMenuStats==='function')refreshMenuStats();
/* 初始状态提示 */
$('stateTxt').textContent='就绪';

/* ====== 会话恢复与清理(文件末尾绑定,确保包装生效) ====== */
(function(){
  /* endRun 后清会话 */
  var baseEndRun=endRun;
  endRun=function(){
    /* 挑战模式:手动结束=按已达成的格数判定 */
    if(typeof CH!=='undefined'&&CH.active&&typeof finishChallenge==='function'){
      finishChallenge(myCellCount()>=CH.target);
    }
    baseEndRun();
    clearSession();
    if(typeof renderChallengeList==='function')renderChallengeList();
  };
  /* 恢复未完成的跑步 */
  var s=recoverSession();
  if(s){
    var dist=0;
    try{
      for(var i=1;i<s.trace.length;i++){
        var a=s.trace[i-1],b=s.trace[i];
        var dLat=(b.lat-a.lat)*111320,dLng=(b.lng-a.lng)*85000;
        dist+=Math.sqrt(dLat*dLat+dLng*dLng);
      }
    }catch(e){}
    if(dist>100){
      /* 主菜单上显示恢复提示 */
      var menuCard=document.querySelector('#menuOv .card');
      if(menuCard){
        var tip=document.createElement('div');
        tip.style.cssText='margin:10px 0;padding:12px;background:rgba(77,227,255,.1);border:1px solid rgba(77,227,255,.3);border-radius:12px;font-size:12px;color:#4de3ff;cursor:pointer;text-align:center;';
        tip.innerHTML='⚡ 检测到上次未完成的跑步('+(dist/1000).toFixed(2)+'km)<br>点击恢复继续';
        tip.onclick=function(){
          mode=s.mode||'gps';
          $('menuOv').classList.remove('show');
          if(!map)initMap();
          trace=s.trace;
          startedAt=s.startedAt||Date.now()-600000;
          sessionGain=s.sessionGain||0;sessionSteal=s.sessionSteal||0;sessionLost=s.sessionLost||0;
          tracking=true;
          if(!ORIGIN&&trace.length)latlngToCell(trace[0].lat,trace[0].lng);
          renderMyCells();renderHistoryTraces();renderRivals();
          if(mode==='demo'){enableDemo();}
          else{startGPS();}
          $('mainBtn').textContent='结束圈地';
          $('mainBtn').classList.add('run');
          $('stateTxt').innerHTML='<b class="warn">● 已恢复会话</b> 继续跑或直接结束圈地结算';
          banner('已恢复上次跑步','⚡');
          beep(520,.12,'triangle',.08);
          tip.remove();
        };
        menuCard.insertBefore(tip,menuCard.firstChild);
      }
    }
  }
})();
