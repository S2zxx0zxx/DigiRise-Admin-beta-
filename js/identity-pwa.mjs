// Private page declares PWA installability only after confirmed identity configuration.
export async function startIdentityPwa(){
 if(!('serviceWorker' in navigator)||!window.isSecureContext)return;
 const manifest=document.createElement('link');manifest.rel='manifest';manifest.href='./manifest-v3.json';document.head.append(manifest);
 const panel=document.createElement('aside');panel.className='v3-pwa-panel';panel.hidden=true;panel.setAttribute('aria-live','polite');document.body.append(panel);
 let promptEvent,waiting,updating=false;
 const show=()=>{
  panel.replaceChildren();panel.hidden=!waiting&&!promptEvent;
  if(waiting){const b=document.createElement('button');b.type='button';b.textContent='Install available update';b.onclick=()=>{updating=true;b.disabled=true;waiting.postMessage({type:'ACTIVATE_UPDATE'})};panel.append(b)}
  if(promptEvent){const b=document.createElement('button');b.type='button';b.textContent='Install DigiRise';b.onclick=async()=>{const current=promptEvent;promptEvent=null;show();try{await current.prompt();await current.userChoice}catch{}};panel.append(b)}
 };
 addEventListener('beforeinstallprompt',event=>{event.preventDefault();promptEvent=event;show()});
 addEventListener('appinstalled',()=>{promptEvent=null;show()});
 navigator.serviceWorker.addEventListener('controllerchange',()=>{if(updating)location.reload()});
 try{
  const registration=await navigator.serviceWorker.register('./service-worker.js');
  const inspect=()=>{if(registration.waiting&&navigator.serviceWorker.controller){waiting=registration.waiting;show()}};
  registration.addEventListener('updatefound',()=>registration.installing?.addEventListener('statechange',inspect));inspect();
 }catch{/* account access remains functional when PWA installation is unavailable */}
}
