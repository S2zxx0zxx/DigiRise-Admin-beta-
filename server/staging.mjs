// Explicit cutover fence. A reviewed production release must replace this staged policy.
export function isolatedStaging(env){
 return typeof env.DR_FIREBASE_PROJECT_ID==='string'&&env.DR_FIREBASE_PROJECT_ID.length>0&&env.DR_FIREBASE_PROJECT_ID===env.DR_OS_V3_STAGING_PROJECT_ID&&env.DR_FIREBASE_PROJECT_ID!=='digirise-partner-os';
}
