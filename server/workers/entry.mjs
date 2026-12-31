// No routes, bindings or production permissions are provisioned by this source.
import {createPortalFetch} from './fetch-adapter.mjs';
import business from '../../api/business.mjs';
import checkout from '../../api/checkout.mjs';
import payuCheckout from '../../api/payu-checkout.mjs';
import payuCallback from '../../api/payu-callback.mjs';
import payuHandoff from '../../api/payu-handoff.mjs';
import payuReturn from '../../api/payu-return.mjs';
import finance from '../../api/finance.mjs';
import guestPayment from '../../api/guest-payment.mjs';
import guest from '../../api/guest.mjs';
import identity from '../../api/identity.mjs';
import intakeProjection from '../../api/intake-projection.mjs';
import provision from '../../api/provision.mjs';
import quote from '../../api/quote.mjs';
import razorpayWebhook from '../../api/razorpay-webhook.mjs';
const handlers=Object.freeze({business,checkout,'payu-checkout':payuCheckout,'payu-callback':payuCallback,'payu-handoff':payuHandoff,'payu-return':payuReturn,finance,'guest-payment':guestPayment,guest,identity,'intake-projection':intakeProjection,provision,quote,'razorpay-webhook':razorpayWebhook});
export default {fetch:createPortalFetch(handlers,{enabled:env=>env?.DR_WORKERS_CANDIDATE_ENABLED==='1'})};
