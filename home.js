/* Homepage interactions reuse the existing recording workflow. */
'use strict';
const diaryMount = document.getElementById('diaryContent');
window.HarmonyDiary?.mount(diaryMount);
const homeDate = document.getElementById('homeDate');
homeDate.textContent = new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'long'}).format(new Date());
document.getElementById('homeImport').addEventListener('click',()=>document.getElementById('backFile').click());
document.getElementById('homeFeatured').addEventListener('click',()=>{chooseAlbum(2);document.getElementById('featured').click();});
document.querySelectorAll('[data-album]').forEach(button=>button.addEventListener('click',()=>{navigate(-1);chooseAlbum(Number(button.dataset.album));}));
document.getElementById('openLibrary').addEventListener('click',()=>window.HarmonyDiary?.openLibrary());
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
document.getElementById('learnHarmony').addEventListener('click',()=>lesson.showModal());
document.querySelectorAll('[data-close-lesson]').forEach(button=>button.addEventListener('click',()=>lesson.close()));
document.getElementById('lessonDemo').addEventListener('click',()=>{lesson.close();document.getElementById('welcomeDemo').click();});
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
