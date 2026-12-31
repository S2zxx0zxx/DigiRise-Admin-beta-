import {guestHandler} from '../server/guest-http.mjs';
import {readGuestPdf,inspectGuestPdf} from '../server/guest-drive.mjs';
export default guestHandler({
 getProvider:async()=>{const {guestProvider}=await import('../server/firebase-guest.mjs');return guestProvider()},
 getPdf:doc=>readGuestPdf({credential:process.env.DR_OS_V3_GUEST_DRIVE_ACCESS_TOKEN,doc}),
 inspectPdf:fileId=>inspectGuestPdf({credential:process.env.DR_OS_V3_GUEST_DRIVE_ACCESS_TOKEN,fileId})
});
