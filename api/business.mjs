import {businessHandler} from '../server/business-http.mjs';
export default businessHandler({getProvider:async()=>{const {businessProvider}=await import('../server/firebase-business.mjs');return businessProvider()}});
