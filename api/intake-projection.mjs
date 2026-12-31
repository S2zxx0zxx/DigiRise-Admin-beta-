import {intakeProjectionHandler} from '../server/intake-projection-http.mjs';
export default intakeProjectionHandler({getProvider:async()=>{
 const {intakeProjectionProvider}=await import('../server/firebase-intake-projection.mjs');
 return intakeProjectionProvider();
}});
