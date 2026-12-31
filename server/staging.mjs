// Explicit cutover fence. A reviewed production release must replace this staged policy.
export function isolatedStaging(env){
 return typeof env.DR_FIREBASE_PROJECT_ID==='string'&&env.DR_FIREBASE_PROJECT_ID.length>0&&env.DR_FIREBASE_PROJECT_ID===env.DR_OS_V3_STAGING_PROJECT_ID&&env.DR_FIREBASE_PROJECT_ID!=='digirise-partner-os';
}

// Restrict the server SDK to the isolated project's default RTDB namespace.
// Named/custom databases require a separately reviewed explicit binding.
export function isolatedDatabaseURL(env){
 if(!isolatedStaging(env)||typeof env.DR_FIREBASE_DATABASE_URL!=='string')return false;
 const project=env.DR_FIREBASE_PROJECT_ID;
 if(!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project))return false;
 try{
  const url=new URL(env.DR_FIREBASE_DATABASE_URL);
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.pathname!=='/'||url.search||url.hash)return false;
  const host=url.hostname;
  if(host===project+'.firebaseio.com'||host===project+'-default-rtdb.firebaseio.com')return true;
  const parts=host.split('.');
  return parts.length===4&&parts[0]===project+'-default-rtdb'&&/^[a-z0-9-]+$/.test(parts[1])&&parts[2]==='firebasedatabase'&&parts[3]==='app';
 }catch{return false}
}
