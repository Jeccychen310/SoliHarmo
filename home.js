/* Homepage interactions reuse the existing recording workflow. */
'use strict';
const diaryMount = document.getElementById('diaryContent');
window.HarmonyDiary?.mount(diaryMount);
const homeDate = document.getElementById('homeDate');
homeDate.textContent = new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'long'}).format(new Date());
document.getElementById('homeImport').addEventListener('click',()=>document.getElementById('backFile').click());
document.getElementById('homeFeatured').addEventListener('click',()=>{chooseAlbum(2);document.getElementById('featured').click();});
document.querySelectorAll('[data-album]').forEach(button=>button.addEventListener('click',()=>{navigate(-1);chooseAlbum(Number(button.dataset.album));}));
function openSongLibrary(){
  if(busy||recording||generating||recognizing)return;
  navigate(-1);
  chooseAlbum(2);
}
document.getElementById('welcomeDemo').addEventListener('click',openSongLibrary);
document.getElementById('openLibrary').addEventListener('click',openSongLibrary);
document.getElementById('openRecordings').addEventListener('click',()=>window.HarmonyDiary?.openLibrary());
document.getElementById('freeSing').addEventListener('click',()=>{
  if(busy||recording||generating||recognizing)return;
  if(ref&&!confirm('要开始一段新的清唱吗？当前片段会被替换，已存进曲库的录音会保留。'))return;
  const silence=audio().createBuffer(1,MAX*sampleRate,sampleRate);
  newBed(silence,'随便唱唱');
  document.getElementById('asrLanguage').value='zh';
  navigate(1);
  set('recInfo','没有伴奏也没关系，准备好就开唱。');
});
const dropZone=document.getElementById('homeDrop');
let dragCount=0;
dropZone.addEventListener('dragenter',e=>{e.preventDefault();dragCount++;dropZone.classList.add('is-dragging');});
dropZone.addEventListener('dragover',e=>{e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='copy';});
dropZone.addEventListener('dragleave',()=>{if(--dragCount<=0){dragCount=0;dropZone.classList.remove('is-dragging');}});
dropZone.addEventListener('drop',e=>{e.preventDefault();dragCount=0;dropZone.classList.remove('is-dragging');const files=e.dataTransfer?.files;if(files?.length)loadBackingFile(files[0]);});
const lesson=document.getElementById('harmonyLesson');
const dailyTips=[
  ['让和声轻一点','先听清自己的声音，再慢慢加入和声。调低一点和声音量，让主旋律站在前面。'],
  ['从一句开始','先挑一句喜欢的旋律，录好这一小段，再给它加上和声。短一点，也很好听。'],
  ['给句尾一点陪伴','试着只给句尾加和声。前面留白，最后几个字会更有层次。'],
  ['先把节奏唱稳','跟着伴奏轻轻打拍子，再开始录音。别急，让每一句都落在舒服的位置。'],
  ['戴上耳机，慢慢唱','用耳机听伴奏，让麦克风更清楚地收下你的声音。录完先听一遍原声。'],
  ['听听高低两条和声','在调音量页面，分别试听高、低和声，再找到适合这首歌的音量。'],
  ['不用每句都加满','给喜欢的片段加和声，也给独唱留一点空间。让声音有呼吸的地方。']
];
document.getElementById('learnHarmony').addEventListener('click',()=>{
  const now=new Date();
  const day=Math.floor(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())/86400000);
  const [title,body]=dailyTips[day%dailyTips.length];
  document.getElementById('dailyTipDate').textContent=new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric'}).format(now)+' · 今天的小练习';
  document.getElementById('dailyTipTitle').textContent=title;
  document.getElementById('dailyTipBody').textContent=body;
  lesson.showModal();
});
document.querySelectorAll('[data-close-lesson]').forEach(button=>button.addEventListener('click',()=>lesson.close()));
document.getElementById('lessonDemo').addEventListener('click',()=>{lesson.close();useSample();});
lesson.addEventListener('click',e=>{if(e.target===lesson){const r=lesson.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)lesson.close();}});
window.addEventListener('studio:navigate',e=>{if(e.detail.step===0){window.HarmonyDiary?.mount(diaryMount);document.getElementById('homeStatus').textContent='';}});
// One animation-frame update per pointer frame; no glow for touch/reduced motion.
const glow=document.getElementById('pointerGlow');
const glowMedia=matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
let glowFrame=0,pointerX=0,pointerY=0,litElement=null;
document.addEventListener('pointermove',e=>{
  if(!glowMedia.matches||e.pointerType==='touch')return;
  pointerX=e.clientX;pointerY=e.clientY;
  const next=e.target.closest('button:not(:disabled),.upload-zone,input[type="range"],summary,a');
  if(next!==litElement){litElement?.classList.remove('pointer-near');litElement=next;litElement?.classList.add('pointer-near');}
  if(!glowFrame)glowFrame=requestAnimationFrame(()=>{
    glowFrame=0;glow.style.transform=`translate3d(${pointerX}px,${pointerY}px,0)`;glow.style.opacity='.85';
    if(litElement){const r=litElement.getBoundingClientRect();litElement.style.setProperty('--light-x',`${pointerX-r.left}px`);litElement.style.setProperty('--light-y',`${pointerY-r.top}px`);}
  });
},{passive:true});
function hideGlow(){glow.style.opacity='0';litElement?.classList.remove('pointer-near');litElement=null;}
document.documentElement.addEventListener('pointerleave',hideGlow);
window.addEventListener('blur',hideGlow);
glowMedia.addEventListener('change',hideGlow);
