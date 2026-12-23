import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { validate } from "../../shared/validation";
import { apiError } from "../../shared/http";
import { productInput, couponInput } from "./entitlements";
import { creditRefusal } from "./entitlement-repository";
const eventId=z.object({id:z.string().min(1).max(64)});
const publicEvent=z.object({handle:z.string().regex(/^[a-z0-9-]+$/).max(80),slug:z.string().regex(/^[a-z0-9-]+$/).max(80)});
const productChange=productInput.omit({kind:true}).strict();
const productId=eventId.extend({product:z.string().length(26)});
const publicProduct=publicEvent.extend({product:z.string().length(26)});
/** Native operator configuration and public purchase commands; every amount is in the installation's currency. */
export const entitlementRoutes=new Hono<AppEnvironment>()
 .get('/api/app/payments/entitlements',async c=>c.json(await c.get('services').payments.entitlements.list()))
 .get('/api/app/event-types/:id/products',validate('param',eventId),async c=>c.json(await c.get('services').payments.entitlements.catalog(c.req.valid('param').id)))
 .post('/api/app/event-types/:id/products',validate('param',eventId),validate('json',productInput),async c=>{
  const event=await c.get('services').eventTypes.getEventType(c.req.valid('param').id);
  if(!event)return apiError(c,404,'event_type_not_found','Event type not found.');
  const result=await c.get('services').payments.entitlements.define(event.id,c.req.valid('json'));
  return result.kind==='refused_amount'?apiError(c,400,result.code,result.message,['amountCents']):c.json(result.product,201);
 })
 .put('/api/app/event-types/:id/products/:product',validate('param',productId),validate('json',productChange),async c=>{
  const {id,product}=c.req.valid('param'),result=await c.get('services').payments.entitlements.change(id,product,c.req.valid('json'));
  if(result.kind==='refused_amount')return apiError(c,400,result.code,result.message,['amountCents']);
  return result.kind==='changed'?c.body(null,204):apiError(c,404,'product_not_found','This appointment product is not available.');
 })
 .delete('/api/app/event-types/:id/products/:product',validate('param',productId),async c=>{
  const {id,product}=c.req.valid('param'),result=await c.get('services').payments.entitlements.remove(id,product);
  if(result==='not_found')return apiError(c,404,'product_not_found','This appointment product is not available.');
  return result==='sold'?apiError(c,409,'product_sold','Customers have bought this product, so it stays in the catalog.'):c.body(null,204);
 })
 .post('/api/app/event-types/:id/coupons',validate('param',eventId),validate('json',couponInput),async c=>{
  const services=c.get('services'),event=await services.eventTypes.getEventType(c.req.valid('param').id);
  if(!event)return apiError(c,404,'event_type_not_found','Event type not found.');
  const result=await services.payments.entitlements.issueCoupon(event.id,c.req.valid('json'));
  return result.kind==='refused'?apiError(c,409,'coupon_unavailable',result.message):c.json(result,201);
 })
 .get('/api/public/book/:handle/:slug/products',validate('param',publicEvent),async c=>{
  const {handle,slug}=c.req.valid('param'),services=c.get('services');
  // A page shared by several people sells nothing.
  if(await services.sharedPages.pages.find(handle,slug))return c.json([]);
  const profile=await services.hostProfile.getPublicProfile(handle,slug);
  const event=profile?await services.eventTypes.resolvePublishedEventForPublicRequest(slug):undefined;
  if(!event||event.status!=='published')return apiError(c,404,'event_not_available','This event type is not available.');
  return c.json(await services.payments.entitlements.offered(event.id));
 })
 .get('/api/public/book/:handle/:slug/purchases/:session',validate('param',publicEvent.extend({session:z.string().regex(/^[\w-]{8,255}$/u)})),async c=>{
  const {handle,slug,session}=c.req.valid('param'),services=c.get('services');
  const profile=await services.hostProfile.getPublicProfile(handle,slug);
  const event=profile?await services.eventTypes.resolvePublishedEventForPublicRequest(slug):undefined;
  const bought=event?await services.payments.entitlements.purchased(event.id,session):undefined;
  return bought?c.json(bought):apiError(c,404,'purchase_not_found','This purchase is not known here.');
 })
 .post('/api/public/book/:handle/:slug/credit',validate('param',publicEvent),validate('json',z.object({email:z.string().trim().email().max(320),code:z.string().min(1).max(200).optional(),durationMinutes:z.number().int().min(5).max(480).optional()}).strict()),async c=>{
  const {handle,slug}=c.req.valid('param'),services=c.get('services'),input=c.req.valid('json');
  const profile=await services.hostProfile.getPublicProfile(handle,slug);
  const event=profile?await services.eventTypes.resolvePublishedEventForPublicRequest(slug):undefined;
  if(!event||event.status!=='published')return apiError(c,404,'event_not_available','This event type is not available.');
  const quote=await services.payments.quote(event.id,input.durationMinutes??event.durationMinutes);
  const approval=await services.bookings.approvalSettings(event.id);
  if(!quote||quote.kind!=='available'||quote.saveCard||quote.taxRequired||approval?.required)return apiError(c,409,'credit_payment_terms_unsupported','Appointment credits cannot be used with these payment terms.');
  const result=await services.payments.entitlements.resolve(event.id,input.email,input.code,quote.snapshot);
  if(result.kind==='refused')return apiError(c,409,result.reason,creditRefusal(result,quote.snapshot.currency),[String(result.balance),...(result.expiresAt?[result.expiresAt]:[])]);
  return c.json({kind:result.kind,entitlement:result.entitlement,discountCents:result.discountCents,dueNowCents:result.dueNowCents,currency:quote.snapshot.currency});
 })
 .post('/api/public/book/:handle/:slug/credit/code',validate('param',publicEvent),validate('json',z.object({email:z.string().trim().email().max(320)}).strict()),async c=>{
  const {handle,slug}=c.req.valid('param'),services=c.get('services');
  const profile=await services.hostProfile.getPublicProfile(handle,slug);
  const event=profile?await services.eventTypes.resolvePublishedEventForPublicRequest(slug):undefined;
  if(!profile||!event||event.status!=='published')return apiError(c,404,'event_not_available','This event type is not available.');
  await services.payments.entitlements.mailCode(event,c.req.valid('json').email,profile.name);
  return c.json({accepted:true},202);
 })
 .post('/api/public/book/:handle/:slug/products/:product/purchase',validate('param',publicProduct),validate('json',z.object({email:z.string().trim().email().max(320),idempotencyKey:z.string().uuid(),currency:z.string().max(3).optional()}).strict()),async c=>{
  const {handle,slug,product}=c.req.valid('param'),services=c.get('services');
  const profile=await services.hostProfile.getPublicProfile(handle,slug);
  const event=profile?await services.eventTypes.resolvePublishedEventForPublicRequest(slug):undefined;
  if(!event||event.status!=='published')return apiError(c,404,'event_not_available','This event type is not available.');
  const input=c.req.valid('json'),result=await services.payments.entitlements.purchase(event.id,product,input.email,input.idempotencyKey,`/book/${handle}/${slug}`,input.currency);
  if(result.kind==='not_found')return apiError(c,404,'product_not_found','This appointment product is not available.');
  if(result.kind==='refused')return apiError(c,409,'purchase_unavailable',result.reason==='price_currency_changed'?'The price is in another currency now. Reload this page to see it.':'This purchase cannot be started.',[result.reason]);
  return c.json(result,201);
 });
