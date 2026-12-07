var ICE={iceServers:[{urls:'stun:stun.cloudflare.com:3478'},{urls:'stun:stun.l.google.com:19302'}]};
function $(id){return document.getElementById(id)}
function show(id){['home','host','view'].forEach(function(x){$(x).hidden=(x!==id)})}
function wsUrl(code,role){return (location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws/'+code+'?role='+role}
function ping(ws){return setInterval(function(){try{ws.send('{"type":"ping"}')}catch(e){}},25000)}

var qc=new URLSearchParams(location.search).get('c');
if(qc&&/^\d{6}$/.test(qc))$('code').value=qc;

/* ---------------- HOST ---------------- */
var stream=null,hws=null,hping=null,peers={},stopped=false,hchain=Promise.resolve(),myCode='';

$('btnHost').onclick=async function(){
  if(!navigator.mediaDevices||!navigator.mediaDevices.getDisplayMedia){
    alert('This device cannot share its screen. Use a laptop or desktop browser (Chrome, Edge, Firefox).');return;
  }
  try{
    stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:60},width:{ideal:3840},height:{ideal:2160}},audio:true});
  }catch(e){return}
  stopped=false;
  var vt=stream.getVideoTracks()[0];
  try{vt.contentHint='detail'}catch(e){}
  vt.onended=stopHost;
  show('host');
  $('hstatus').textContent='Connecting…';
  openRoom(0);
};

function openRoom(tries){
  if(stopped)return;
  var code=String(Math.floor(100000+Math.random()*900000));
  var ws=new WebSocket(wsUrl(code,'host'));
  var opened=false;
  ws.onopen=function(){
    opened=true;hws=ws;myCode=code;
    $('hcode').textContent=code;
    $('hstatus').textContent='Waiting for the other device…';
    hping=ping(ws);
  };
  ws.onclose=function(){
    clearInterval(hping);
    if(stopped)return;
    if(!opened){
      if(tries<6)openRoom(tries+1);else $('hstatus').textContent='Could not connect. Check your internet and try again.';
    }else{
      $('hstatus').textContent='Connection lost. Stop and start again.';
    }
  };
  ws.onmessage=function(ev){
    var m;try{m=JSON.parse(ev.data)}catch(e){return}
    hchain=hchain.then(function(){return hostMsg(m)}).catch(function(){});
  };
}

function hsend(o){if(hws&&hws.readyState===1)hws.send(JSON.stringify(o))}

async function hostMsg(m){
  if(m.type==='join'){addPending(m.from)}
  else if(m.type==='leave'){dropPeer(m.from)}
  else if(m.type==='answer'&&peers[m.from]){await peers[m.from].setRemoteDescription({type:'answer',sdp:m.sdp})}
  else if(m.type==='ice'&&peers[m.from]&&m.candidate){try{await peers[m.from].addIceCandidate(m.candidate)}catch(e){}}
}

function addPending(id){
  var d=document.createElement('div');d.className='pend';d.id='p'+id;
  var t=document.createElement('span');t.textContent='A device wants to watch';
  var a=document.createElement('button');a.textContent='Allow';
  var n=document.createElement('button');n.className='alt';n.textContent='Deny';
  a.onclick=function(){d.remove();allow(id)};
  n.onclick=function(){d.remove();hsend({to:id,type:'deny'})};
  d.appendChild(t);d.appendChild(a);d.appendChild(n);
  $('pendlist').appendChild(d);
}

async function allow(id){
  var pc=new RTCPeerConnection(ICE);
  peers[id]=pc;
  stream.getTracks().forEach(function(t){pc.addTrack(t,stream)});
  pc.getSenders().forEach(function(s){
    if(s.track&&s.track.kind==='video'){
      try{
        var p=s.getParameters();
        if(!p.encodings||!p.encodings.length)p.encodings=[{}];
        p.encodings[0].maxBitrate=12000000;
        s.setParameters(p).catch(function(){});
      }catch(e){}
    }
  });
  pc.onicecandidate=function(e){if(e.candidate)hsend({to:id,type:'ice',candidate:e.candidate})};
  pc.onconnectionstatechange=updateCount;
  var offer=await pc.createOffer();
  await pc.setLocalDescription(offer);
  hsend({to:id,type:'offer',sdp:offer.sdp});
}

function dropPeer(id){
  var pc=peers[id];if(pc){try{pc.close()}catch(e){}delete peers[id]}
  var p=$('p'+id);if(p)p.remove();
  updateCount();
}

function updateCount(){
  var n=0;for(var k in peers){if(peers[k].connectionState==='connected')n++}
  $('hstatus').textContent=n?('Sharing to '+n+' device'+(n>1?'s':'')):'Waiting for the other device…';
}

function stopHost(){
  stopped=true;
  clearInterval(hping);
  if(hws){try{hws.close()}catch(e){}hws=null}
  for(var k in peers){try{peers[k].close()}catch(e){}}
  peers={};
  if(stream){stream.getTracks().forEach(function(t){t.onended=null;t.stop()});stream=null}
  $('pendlist').innerHTML='';
  show('home');
}
$('btnStop').onclick=stopHost;
$('btnCopy').onclick=function(){
  var link=location.origin+'/?c='+myCode;
  if(navigator.clipboard)navigator.clipboard.writeText(link).then(function(){$('btnCopy').textContent='Copied'},function(){});
  setTimeout(function(){$('btnCopy').textContent='Copy link'},1500);
};

/* ---------------- VIEWER ---------------- */
var vws=null,vpc=null,vping=null,vchain=Promise.resolve(),barTimer=null;

$('code').addEventListener('keydown',function(e){if(e.key==='Enter')watch()});
$('btnWatch').onclick=watch;

function vmsg(t){$('vmsg').textContent=t;$('vmsg').hidden=!t}
function vsend(o){if(vws&&vws.readyState===1)vws.send(JSON.stringify(o))}

function watch(){
  var code=$('code').value.trim();
  if(!/^\d{6}$/.test(code)){alert('Enter the 6 digit code');return}
  show('view');
  vmsg('Connecting…');
  var ws=new WebSocket(wsUrl(code,'viewer'));
  vws=ws;
  ws.onopen=function(){vmsg('Waiting for the host to allow you…');vping=ping(ws)};
  ws.onclose=function(){
    clearInterval(vping);
    if(vws===ws&&!$('vid').srcObject)vmsg($('vmsg').textContent||'Disconnected');
  };
  ws.onmessage=function(ev){
    var m;try{m=JSON.parse(ev.data)}catch(e){return}
    vchain=vchain.then(function(){return viewerMsg(m)}).catch(function(){});
  };
  showBar();
}

async function viewerMsg(m){
  if(m.type==='error'){vmsg('No screen is being shared with that code.')}
  else if(m.type==='deny'){vmsg('The host said no.')}
  else if(m.type==='ended'){$('vid').srcObject=null;vmsg('Sharing stopped.')}
  else if(m.type==='offer'){
    if(vpc){try{vpc.close()}catch(e){}}
    var pc=new RTCPeerConnection(ICE);vpc=pc;
    pc.ontrack=function(e){
      $('vid').srcObject=e.streams[0];
      $('vid').play().catch(function(){});
      vmsg('');
    };
    pc.onicecandidate=function(e){if(e.candidate)vsend({type:'ice',candidate:e.candidate})};
    pc.onconnectionstatechange=function(){
      if(pc.connectionState==='failed'){vmsg('Could not connect directly. Try both devices on the same Wi-Fi.')}
    };
    await pc.setRemoteDescription({type:'offer',sdp:m.sdp});
    var ans=await pc.createAnswer();
    await pc.setLocalDescription(ans);
    vsend({type:'answer',sdp:ans.sdp});
  }
  else if(m.type==='ice'&&vpc&&m.candidate){try{await vpc.addIceCandidate(m.candidate)}catch(e){}}
}

function leave(){
  clearInterval(vping);
  if(vws){var w=vws;vws=null;try{w.close()}catch(e){}}
  if(vpc){try{vpc.close()}catch(e){}vpc=null}
  $('vid').srcObject=null;
  if(document.fullscreenElement)document.exitFullscreen().catch(function(){});
  show('home');
}
$('bLeave').onclick=leave;
$('bSound').onclick=function(){var v=$('vid');v.muted=!v.muted;$('bSound').textContent=v.muted?'Sound':'Mute'};
$('bFull').onclick=function(){
  if(document.fullscreenElement)document.exitFullscreen();
  else if(document.documentElement.requestFullscreen)document.documentElement.requestFullscreen().catch(function(){});
  else if($('vid').webkitEnterFullscreen)$('vid').webkitEnterFullscreen();
};
function showBar(){
  $('bar').classList.remove('hide');
  clearTimeout(barTimer);
  barTimer=setTimeout(function(){$('bar').classList.add('hide')},3500);
}
$('view').addEventListener('mousemove',showBar);
$('view').addEventListener('touchstart',showBar);
$('vid').addEventListener('dblclick',function(){$('bFull').click()});
