// ====== 用户 ID 与档案系统 ======
var PROFILE_KEY='kyro_profile_v1';
var profile=null;
function loadProfile(){
  try{
    profile=JSON.parse(localStorage.getItem(PROFILE_KEY));
  }catch(e){profile=null;}
  if(!profile||!profile.uid){
    profile={
      uid:'P'+Math.random().toString(36).slice(2,8).toUpperCase(),
      name:'跑者'+Math.floor(Math.random()*900+100),
      color:'#ffd166',
      createdAt:Date.now()
    };
    saveProfile();
  }
}
function saveProfile(){
  try{localStorage.setItem(PROFILE_KEY,JSON.stringify(profile));}catch(e){}
}

/* ====== 模拟多人系统（本地实时对手）====== */
/* 真人后端就绪前的体验层：对手在地图上实时跑动、圈地、和你抢 */
var SIM={players:[],t:0,enabled:false};
var SIM_NAMES=[
  {name:'王哥',  color:'#5eb8ff', body:'rgba(46,111,162,.5)'},
  {name:'李姐',  color:'#ff7854', body:'rgba(158,66,44,.5)'},
  {name:'小张',  color:'#d472e8', body:'rgba(127,52,133,.5)'},
  {name:'老刘',  color:'#4dd0a4', body:'rgba(40,128,95,.5)'},
];
function simInit(){
  if(SIM.enabled||!ORIGIN)return;
  SIM.enabled=true;
  SIM.players=SIM_NAMES.slice(0,3).map(function(cfg,i){
    var ang=Math.random()*Math.PI*2;
    var dist=250+Math.random()*350;
    var p={
      name:cfg.name,color:cfg.color,body:cfg.body,
      id:i+2,
      /* 出现在你 250-600m 外的随机位置 */
      gx:Math.floor(Math.cos(ang)*dist/20),
      gy:Math.floor(Math.sin(ang)*dist/20),
      homeX:0,homeY:0,
      phase:Math.random()*Math.PI*2,
      speed:1.5+Math.random()*2,   /* m/s 慢跑 */
      mode:'expand',
      trail:[],
      marker:null,line:null,
      cells:{},
      area:0,
      chat:['来了来了','今天状态不错','这片区是我的','谁动我的地','跑起来！','差一点'][Math.floor(Math.random()*6)]
    };
    p.homeX=p.gx;p.homeY=p.gy;
    return p;
  });
  /* 初始化地盘:每人一小块 */
  SIM.players.forEach(function(p){
    for(var dx=-2;dx<=2;dx++)for(var dy=-2;dy<=2;dy++){
      var key=(p.gx+dx)+','+(p.gy+dy);
      save.rivalCells[key]=p.id;
      p.cells[key]=1;
    }
    p.area=25;
    simDraw(p);
  });
}
function simIdOf(p){return p.id;}
function simDraw(p){
  if(!map)return;
  var lat=ORIGIN.lat+p.gy*20/ORIGIN.mPerLat;
  var lng=ORIGIN.lng+p.gx*20/ORIGIN.mPerLng;
  var g=wgs2gcj(lat,lng);
  if(!p.marker){
    p.marker=L.circleMarker([g.lat,g.lng],{radius:7,color:'#fff',weight:2,fillColor:p.color,fillOpacity:1}).addTo(map);
    p.marker.bindTooltip(p.name,{permanent:false,direction:'top'});
  }else{
    p.marker.setLatLng([g.lat,g.lng]);
  }
  /* 尾迹 */
  if(p.trail.length>1){
    var ll=p.trail.map(function(t){
      var gl=wgs2gcj(t.lat,t.lng);
      return [gl.lat,gl.lng];
    });
    if(!p.line){
      p.line=L.polyline(ll,{color:p.color,weight:2.5,opacity:.55}).addTo(map);
    }else{
      p.line.setLatLngs(ll);
    }
  }
}
/* 每 3 秒推进一步:对手沿轨迹移动,画圈,占地 */
function simTick(dt){
  if(!SIM.enabled||!ORIGIN)return;
  SIM.t+=dt;
  SIM.players.forEach(function(p){
    /* 目标点:绕 home 画圈(半径 80-150m) */
    var R=100+Math.sin(p.phase*0.7)*40;
    var wx=Math.cos(SIM.t*p.speed/R+p.phase)*R;
    var wy=Math.sin(SIM.t*p.speed/R+p.phase)*R;
    var newGx=p.homeX+Math.round(wx/20);
    var newGy=p.homeY+Math.round(wy/20);
    /* 记录轨迹(世界坐标 latlng) */
    var lat=ORIGIN.lat+newGy*20/ORIGIN.mPerLat;
    var lng=ORIGIN.lng+newGx*20/ORIGIN.mPerLng;
    if(!p.trail.length||Math.abs(p.trail[p.trail.length-1].lat-lat)>0.00005){
      p.trail.push({lat:lat,lng:lng});
      if(p.trail.length>80)p.trail.shift();
    }
    p.gx=newGx;p.gy=newGy;
    /* 圈地:轨迹点周围一圈算他的(模拟圈地成功) */
    if(SIM.t%(30+Math.random()*20)<dt){
      for(var dx=-1;dx<=1;dx++)for(var dy=-1;dy<=1;dy++){
        var key=(newGx+dx)+','+(newGy+dy);
        if(!save.cells[key]&&Math.random()<.4){
          if(save.rivalCells[key]!==simIdOf(p)){
            if(save.rivalCells[key]){
              /* 抢别人的 */
              var victim=simIdOf(p);
              SIM.players.forEach(function(q){
                if(q.cells[key]&&simIdOf(q)!==victim)delete q.cells[key];
              });
            }
          }
          save.rivalCells[key]=simIdOf(p);
          p.cells[key]=1;
        }
      }
      renderRivals();
    }
    simDraw(p);
  });
}
/* 模拟弹幕:对手说话 */
var simChatTm=0;
function simChat(dt){
  if(!SIM.enabled)return;
  simChatTm-=dt;
  if(simChatTm<=0){
    simChatTm=14+Math.random()*20;
    var p=SIM.players[Math.floor(Math.random()*SIM.players.length)];
    if(p&&tracking)toast(p.name+'：'+p.chat);
  }
}
