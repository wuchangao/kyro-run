/* ====== 挑战模式(原演示模式升级) ======
 * 室内可玩的核心玩法:限时抢地挑战
 * 地图预置对手地块 → 限时画轨迹圈地 → 完成目标过关
 */
var CHALLENGES=[
  {id:1, icon:'🌱', name:'新手初圈',   target:15,  time:60,  desc:'圈 15 格地（学习怎么围环）'},
  {id:2, icon:'⚔️', name:'掠夺者',   target:25,  time:45,  desc:'抢对手 25 格（切进他的地盘）'},
  {id:3, icon:'🏃', name:'速度与激情', target:40,  time:35,  desc:'35 秒圈 40 格'},
  {id:4, icon:'👑', name:'地王争霸',   target:80,  time:60,  desc:'60 秒圈 80 格'},
  {id:5, icon:'💀', name:'极限挑战',   target:120, time:50,  desc:'50 秒 120 格——手速的极限'},
];
var CH={active:false,level:0,timeLeft:0,gained:0,target:0,timerId:null};

function startChallenge(lv){
  var ch=CHALLENGES[lv];
  if(!ch)return;
  CH.active=true;CH.level=lv;CH.gained=0;CH.target=ch.target;CH.timeLeft=ch.time;
  CH._baseCells=null; /* 首次结算时记录基准 */
  mode='demo';
  /* 挑战场地:地图上预置对手地块 */
  seedChallengeField(lv);
  enterGame('demo');
  $('menuOv').classList.remove('show');
  /* 计时器 */
  clearInterval(CH.timerId);
  CH.timerId=setInterval(function(){
    if(!CH.active)return;
    CH.timeLeft--;
    updateHUD();
    if(CH.timeLeft<=0){
      finishChallenge(false);
    }else if(CH.timeLeft<=10){
      beep(880,.08,'square',.06);
    }
  },1000);
  banner('挑战: '+ch.name+' 开始!','🎮');
  $('stateTxt').innerHTML='<b class="warn">⏱ '+CH.timeLeft+'s</b> 圈地 '+CH.gained+'/'+CH.target+' 格';
}
function seedChallengeField(lv){
  if(!ORIGIN)latlngToCell(39.96664,116.40289);
  /* 对手地块:环形分布在挑战区域 */
  var rings=[{r:8,n:2},{r:12,n:3},{r:15,n:4}];
  var ring=rings[Math.min(lv,rings.length-1)];
  for(var i=0;i<ring.n;i++){
    var ang=(Math.PI*2*i/ring.n)+lv;
    var cx=Math.round(Math.cos(ang)*ring.r);
    var cy=Math.round(Math.sin(ang)*ring.r);
    var size=4+lv;
    for(var dx=-size;dx<=size;dx++)for(var dy=-size;dy<=size;dy++){
      if(dx*dx+dy*dy<=size*size){
        var key=(cx+dx)+','+(cy+dy);
        if(!save.cells[key]){
          save.rivalCells[key]=((i%4)+2);
        }
      }
    }
  }
  renderRivals();
}
function finishChallenge(win){
  if(!CH.active)return;
  CH.active=false;
  clearInterval(CH.timerId);
  var ch=CHALLENGES[CH.level];
  tracking=false;
  if(win){
    var unlocked=save.chUnlocked||1;
    if(CH.level+1>=unlocked&&CH.level+1<CHALLENGES.length){
      save.chUnlocked=CH.level+2;
    }
    persist();
    beep(660,.25,'triangle',.12,1320);
    showEnd({gained:CH.gained,stolen:0});
    $('endTag').textContent='🏆 挑战成功:'+ch.name+'!';
  }else{
    beep(200,.4,'sawtooth',.1,80);
    showEnd({gained:CH.gained,stolen:0});
    $('endTag').textContent='⏰ 时间到!差 '+(CH.target-CH.gained)+' 格——再试一次?';
  }
  CH.gained=0;
}
/* 挑战中实时更新目标进度 */
function challengeProgress(gainedNow){
  if(!CH.active)return;
  if(CH._baseCells===null)CH._baseCells=0; /* demo 模式从零开始 */
  CH.gained=gainedNow;
  var ch=CHALLENGES[CH.level];
  $('stateTxt').innerHTML='<b class="warn">⏱ '+CH.timeLeft+'s</b> 圈地 '+CH.gained+'/'+CH.target+' 格';
  if(CH.gained>=CH.target){
    finishChallenge(true);
  }
}
