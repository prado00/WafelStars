require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Telegraf, Markup } = require('telegraf');

const app = express();
app.use(express.json({limit:'1mb'}));
const PUBLIC_DIR = path.join(__dirname,'public');
const INDEX_FILE = path.join(PUBLIC_DIR,'index.html');
app.use(express.static(PUBLIC_DIR));
// Health check for Render / uptime monitors
app.get('/healthz',(req,res)=>res.type('text').send('ok'));
// Main page (explicit route, so "/" never falls through to "Cannot GET /")
app.get('/',(req,res)=>{
 if(!fs.existsSync(INDEX_FILE)) return res.status(500).type('text').send('index.html not found. Expected at: public/index.html');
 res.sendFile(INDEX_FILE);
});
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname,'data');
const DB_PATH = path.join(DATA_DIR,'db.json');
const EMPTY_DB = {users:{},listings:[],favorites:{},orders:[]};
// Make sure data/db.json exists so the first write never fails
try{
 fs.mkdirSync(DATA_DIR,{recursive:true});
 if(!fs.existsSync(DB_PATH)) fs.writeFileSync(DB_PATH,JSON.stringify(EMPTY_DB,null,2));
}catch(e){console.error('Cannot prepare database file:',e.message);}
console.log('Startup check -> public/index.html:',fs.existsSync(INDEX_FILE)?'found':'MISSING','| db:',DB_PATH,'| NODE_ENV:',process.env.NODE_ENV||'(not set)','| BOT_TOKEN:',process.env.BOT_TOKEN?'set':'NOT SET');
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const WEBAPP_URL = process.env.WEBAPP_URL || `http://localhost:${PORT}`;
const bot = BOT_TOKEN ? new Telegraf(BOT_TOKEN) : null;

const catalog = [
 {id:'gift-001',name:"Durov's Cap",collection:'Durov’s Cap',model:'Midnight',number:2841,price:34.5,kind:'Collectible gift',image:'🎩'},
 {id:'gift-002',name:'Plush Pepe',collection:'Plush Pepe',model:'Emerald',number:907,price:89,kind:'Collectible gift',image:'🐸'},
 {id:'gift-003',name:'Eternal Rose',collection:'Eternal Rose',model:'Velvet',number:12450,price:12.8,kind:'Collectible gift',image:'🌹'},
 {id:'gift-004',name:'Signet Ring',collection:'Signet Ring',model:'Gold',number:3201,price:18.2,kind:'Collectible gift',image:'💍'},
 {id:'gift-005',name:'Diamond Star',collection:'Diamond Star',model:'Blue Ice',number:661,price:56,kind:'Collectible gift',image:'💎'},
 {id:'gift-006',name:'Homemade Cake',collection:'Homemade Cake',model:'Cherry',number:7822,price:7.4,kind:'Collectible gift',image:'🎂'},
 {id:'gift-007',name:'Jelly Bunny',collection:'Jelly Bunny',model:'Cotton',number:1102,price:23.9,kind:'Collectible gift',image:'🐰'},
 {id:'gift-008',name:'Lol Pop',collection:'Lol Pop',model:'Candy',number:4490,price:9.6,kind:'Collectible gift',image:'🍭'}
];
function readDB(){ try{return {...EMPTY_DB,...JSON.parse(fs.readFileSync(DB_PATH,'utf8'))};}catch{return {users:{},listings:[],favorites:{},orders:[]};}}
function writeDB(db){fs.mkdirSync(DATA_DIR,{recursive:true});fs.writeFileSync(DB_PATH,JSON.stringify(db,null,2));}
function verifyInitData(initData){
 if(!BOT_TOKEN || !initData) return null;
 const params=new URLSearchParams(initData); const hash=params.get('hash'); if(!hash)return null; params.delete('hash');
 const dataCheck=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');
 const secret=crypto.createHmac('sha256','WebAppData').update(BOT_TOKEN).digest();
 const calculated=crypto.createHmac('sha256',secret).update(dataCheck).digest('hex');
 const a=Buffer.from(calculated),b=Buffer.from(hash);
 if(a.length!==b.length||!crypto.timingSafeEqual(a,b)) return null;
 const authDate=Number(params.get('auth_date')||0);
 if(Date.now()/1000-authDate>86400) return null;
 try{return JSON.parse(params.get('user')||'{}');}catch{return null;}
}
function userFrom(req){
 const tg=verifyInitData(req.headers['x-telegram-init-data']);
 if(tg?.id) return {id:String(tg.id),username:tg.username||'telegram_user',first_name:tg.first_name||'Collector'};
 // Development-only local identity. Disable before public launch.
 if(process.env.NODE_ENV==='production') return null;
 return {id:String(req.headers['x-demo-user']||'demo-1001'),username:'demo_collector',first_name:'Demo'};
}
app.get('/api/config',(req,res)=>res.json({brand:'GIFT MARKET',demo:process.env.NODE_ENV!=='production',currency:'TON',starsTopupAvailable:false}));
app.get('/api/catalog',(req,res)=>res.json({items:catalog,notice:'Sample inventory for development. Not live marketplace listings.'}));
app.get('/api/market',(req,res)=>{const db=readDB();res.json(db.listings.filter(x=>x.status==='active'));});
app.get('/api/me',(req,res)=>{const u=userFrom(req);if(!u)return res.status(401).json({error:'Telegram authentication required'});const db=readDB();db.users[u.id]={...db.users[u.id],...u};writeDB(db);res.json({user:u,favorites:db.favorites[u.id]||[],orders:db.orders.filter(x=>x.userId===u.id)});});
app.post('/api/favorite',(req,res)=>{const u=userFrom(req);if(!u)return res.status(401).json({error:'Telegram authentication required'});const {giftId}=req.body||{};if(!catalog.some(x=>x.id===giftId))return res.status(400).json({error:'Unknown gift'});const db=readDB();db.favorites[u.id]=db.favorites[u.id]||[];const list=db.favorites[u.id];db.favorites[u.id]=list.includes(giftId)?list.filter(x=>x!==giftId):[...list,giftId];writeDB(db);res.json({favorites:db.favorites[u.id]});});
app.post('/api/listings',(req,res)=>{const u=userFrom(req);if(!u)return res.status(401).json({error:'Telegram authentication required'});const {giftId,price}=req.body||{};const gift=catalog.find(x=>x.id===giftId);const p=Number(price);if(!gift||!Number.isFinite(p)||p<=0||p>1000000)return res.status(400).json({error:'Check gift and price'});const db=readDB();const item={id:crypto.randomUUID(),giftId,name:gift.name,emoji:gift.image,collection:gift.collection,price:p,sellerId:u.id,seller:u.username,status:'active',createdAt:new Date().toISOString(),demo:true};db.listings.unshift(item);writeDB(db);res.json(item);});
app.delete('/api/listings/:id',(req,res)=>{const u=userFrom(req);if(!u)return res.status(401).json({error:'Telegram authentication required'});const db=readDB();const item=db.listings.find(x=>x.id===req.params.id&&x.sellerId===u.id&&x.status==='active');if(!item)return res.status(404).json({error:'Listing not found'});item.status='cancelled';writeDB(db);res.json({ok:true});});
app.post('/api/orders',(req,res)=>{const u=userFrom(req);if(!u)return res.status(401).json({error:'Telegram authentication required'});const {listingId}=req.body||{};const db=readDB();const listing=db.listings.find(x=>x.id===listingId&&x.status==='active');if(!listing)return res.status(404).json({error:'Listing unavailable'});if(listing.sellerId===u.id)return res.status(400).json({error:'Cannot buy your own listing'});listing.status='demo_sold';const order={id:crypto.randomUUID(),listingId,userId:u.id,giftName:listing.name,price:listing.price,status:'demo_pending',createdAt:new Date().toISOString(),note:'Demo order only — no payment or gift transfer occurred.'};db.orders.unshift(order);writeDB(db);res.json(order);});
app.post('/api/stars-info',(req,res)=>res.status(501).json({error:'Automatic Stars top-up to a personal Telegram balance is not available through the standard Bot API. Use Telegram-supported Stars purchase flows or a verified authorized provider.'}));

if(bot){
 bot.start(ctx=>ctx.reply(`Welcome to Gift Market, ${ctx.from.first_name || 'collector'}.\n\nExplore Telegram collectible gifts and market listings. Demo mode: inventory and orders are not live.`,Markup.inlineKeyboard([[Markup.button.webApp('Open marketplace',WEBAPP_URL)],[Markup.button.url('Official Telegram Stars purchase','https://t.me/PremiumBot')]])));
 bot.command('market',ctx=>ctx.reply('Open the gift marketplace:',Markup.inlineKeyboard([[Markup.button.webApp('Open Mini App',WEBAPP_URL)]])));
 bot.help(ctx=>ctx.reply('/start — launch\n/market — open marketplace\n/help — help'));
 bot.catch((err)=>console.error('Bot error',err));
 bot.launch(()=>console.log('Telegram bot started')).catch(e=>console.error('Bot launch failed:',e.message));
 process.once('SIGINT',()=>bot.stop('SIGINT'));process.once('SIGTERM',()=>bot.stop('SIGTERM'));
}else{
 console.warn('BOT_TOKEN is not set: the website works, but the Telegram bot and Telegram sign-in are disabled.');
}
// Return JSON (not an HTML stack trace) if an API handler throws
app.use((err,req,res,next)=>{console.error('Server error:',err);res.status(500).json({error:'Internal server error'});});
app.listen(PORT,'0.0.0.0',()=>console.log(`GiftMarket listening on port ${PORT}`));
