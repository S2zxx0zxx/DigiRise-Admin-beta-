/* Native workspace navigation: existing handlers remain the sole tab controller. */
(function(){
 const body=document.body,nav=document.getElementById('workspace-navigation');
 if(!nav||!body)return;
 const menu=document.querySelector('.workspace-menu'),collapse=document.querySelector('.workspace-collapse'),backdrop=document.querySelector('.workspace-backdrop');
 const tabs=Array.from(nav.querySelectorAll('.tab-btn[data-target]'));
 const shapes=['M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z','M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M20 8v6 M17 11h6','M3 7h18v14H3z M8 7V3h8v4','M3 6h18v15H3z M3 10h18 M16 15h2','M12 3v18 M3 12h18','M4 5h16v12H8l-4 4z','M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z','M4 5h16v14H4z M8 9h8 M8 13h3','M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 22v-2a8 8 0 0 1 16 0v2'];
 function icon(i){const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');s.setAttribute('class','workspace-nav-icon');const p=document.createElementNS(s.namespaceURI,'path');p.setAttribute('d',shapes[i%shapes.length]);s.append(p);return s}
 tabs.forEach((b,i)=>{const text=b.textContent.trim();b.title=text;b.setAttribute('aria-label',text);const label=document.createElement('span');label.className='workspace-nav-label';label.textContent=text;b.replaceChildren(icon(i),label)});
 const mq=matchMedia('(min-width:1024px)');
 const key='digirise.workspace.collapsed';
 function applyCollapse(value){body.classList.toggle('workspace-collapsed',value);collapse.setAttribute('aria-expanded',String(!value));collapse.setAttribute('aria-label',value?'Expand navigation':'Collapse navigation');collapse.textContent=value?'›':'‹'}
 try{applyCollapse(localStorage.getItem(key)==='true')}catch{applyCollapse(false)}
 collapse.addEventListener('click',()=>{const next=!body.classList.contains('workspace-collapsed');applyCollapse(next);try{localStorage.setItem(key,String(next))}catch{}});
 function drawer(open,restore=true){body.classList.toggle('workspace-open',open);backdrop.hidden=!open;menu.setAttribute('aria-expanded',String(open));if(open)tabs[0]?.focus();else if(restore&&!mq.matches)menu.focus()}
 menu.addEventListener('click',()=>drawer(!body.classList.contains('workspace-open')));backdrop.addEventListener('click',()=>drawer(false));
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&body.classList.contains('workspace-open'))drawer(false);if(e.key==='Tab'&&body.classList.contains('workspace-open')){const items=Array.from(nav.querySelectorAll('button:not([disabled])'));const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}});
 mq.addEventListener('change',()=>drawer(false,false));
 nav.querySelector('.workspace-command').addEventListener('click',()=>{drawer(false,false);document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true,cancelable:true}))});
 const dock=document.createElement('nav');dock.className='workspace-dock';dock.setAttribute('aria-label','Quick navigation');
 const keys=body.classList.contains('os-admin')?['dash-dashboard','dash-partners','dash-deals','dash-payouts','dash-settings']:['overview','pipeline','logDeal','payouts','profile'];
 const labels=body.classList.contains('os-admin')?['Home','Partners','Deals','Payouts','Settings']:['Home','Deals','Add','Wallet','Profile'];
 keys.forEach((k,i)=>{const target=tabs.find(t=>t.dataset.target===k);if(!target)return;const b=document.createElement('button');b.type='button';b.dataset.workspaceTarget=k;b.append(icon(i),document.createTextNode(labels[i]));b.addEventListener('click',()=>target.click());dock.append(b)});
 body.append(dock);
 function sync(){const active=tabs.find(t=>t.classList.contains('active'));tabs.forEach(t=>{if(t===active)t.setAttribute('aria-current','page');else t.removeAttribute('aria-current')});dock.querySelectorAll('button').forEach(b=>{if(b.dataset.workspaceTarget===active?.dataset.target)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});const heading=document.querySelector('.os-page-intro h1');if(heading&&active)heading.textContent=active.getAttribute('aria-label')}
 tabs.forEach(t=>t.addEventListener('click',()=>{queueMicrotask(sync);if(body.classList.contains('workspace-open'))drawer(false,false)}));
 const observer=new MutationObserver(sync);tabs.forEach(t=>observer.observe(t,{attributes:true,attributeFilter:['class']}));sync();body.classList.add('workspace-ready');
})();
