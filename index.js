
const fs = require('fs');
const express = require('express');
const bodyParser = require('body-parser');
const { Telegraf, Markup } = require('telegraf');
const TOKEN = process.env.BOT_TOKEN || '';
const ADMIN_KEY = process.env.ADMIN_KEY || 'change_me_admin_key';
const ADMIN_ID = process.env.ADMIN_ID || '';
const PORT = process.env.PORT || 3000;
const app = express();
app.use(bodyParser.json());
app.use(express.static('.'));
const DB_FILE = './db.json';
function readDB(){ try{return JSON.parse(fs.readFileSync(DB_FILE));}catch(e){return {orders:[], carts:{}};} }
function writeDB(d){ fs.writeFileSync(DB_FILE, JSON.stringify(d, null,2)); }
let CATALOG = {};
try{ CATALOG = JSON.parse(fs.readFileSync('./catalog.json')); }catch(e){ CATALOG={meta:{name:'Shop'}, categories:{}}; }
// Admin web endpoint
app.get('/admin/orders', (req,res)=>{
  const key = req.query.key || '';
  if(key !== ADMIN_KEY) return res.status(401).json({error:'unauthorized'});
  const db = readDB(); res.json(db.orders);
});
// webhook receiver
app.post(process.env.WEBHOOK_PATH || '/webhook', async (req,res)=>{ res.json({ok:true}); });
app.get('/', (req,res)=> res.send(CATALOG.meta && CATALOG.meta.name ? CATALOG.meta.name + ' is running' : 'Bot running'));
app.listen(PORT, ()=>console.log('Server started on port', PORT));
if(!TOKEN) console.warn('BOT_TOKEN not set - bot will not start.');
if(TOKEN){
  const bot = new Telegraf(TOKEN);
  // helper for language (basic): check message lang via /lang command or default ru
  const userLang = {}; // userId->'ru'|'en'
  bot.start(async (ctx)=>{
    const uid = String(ctx.from.id);
    const lang = userLang[uid] || 'ru';
    const meta = CATALOG.meta || {};
    const name = meta.name || 'Shop';
    const slogan = (meta.slogan && (meta.slogan[lang]||meta.slogan)) || '';
    await ctx.reply((lang==='ru'?('Добро пожаловать в '+name):('Welcome to '+name)) + '\\n' + slogan, Markup.keyboard([['📋 Каталог','🧾 Корзина'], ['🌐 RU/EN','⚙️ Профиль']]).resize());
  });
  // toggle lang
  bot.hears('🌐 RU/EN', async (ctx)=>{
    const uid = String(ctx.from.id); userLang[uid] = (userLang[uid] === 'en' ? 'ru' : 'en');
    await ctx.reply('Language set to ' + userLang[uid]);
  });
  bot.hears('📋 Каталог', async (ctx)=>{
    const lang = userLang[String(ctx.from.id)] || 'ru';
    const cats = Object.keys(CATALOG.categories || {});
    if(!cats.length) return ctx.reply(lang==='ru'?'Каталог пуст.':'Catalog is empty.');
    await ctx.reply(lang==='ru'?'Выберите категорию:':'Choose category:', Markup.keyboard(cats.map(c=>[c])).resize());
  });
  bot.on('text', async (ctx)=>{
    const text = ctx.message && ctx.message.text ? ctx.message.text : '';
    const uid = String(ctx.from.id); const lang = userLang[uid] || 'ru';
    // if category
    if(CATALOG.categories && CATALOG.categories[text]){
      const items = CATALOG.categories[text];
      for(let i=0;i<items.length;i++){
        const it = items[i];
        const title = (typeof it.title === 'object') ? (it.title[lang] || it.title['ru']) : it.title;
        const desc = (typeof it.description === 'object') ? (it.description[lang] || it.description['ru']) : it.description;
        const caption = `${i+1}. ${title} — ${it.price}₽\n${it.weight}\n${typeof it.ingredients==='object' ? (it.ingredients[lang]||it.ingredients['ru']) : it.ingredients}\n\n${desc}`;
        try{ if(it.image && fs.existsSync(it.image)) await ctx.replyWithPhoto({source: it.image},{caption}); else await ctx.reply(caption); }catch(e){ await ctx.reply(caption); }
      }
      await ctx.reply(lang==='ru'?'Чтобы добавить: отправьте "add <номер>"':'To add: send "add <number)"', Markup.keyboard([['🧾 Корзина','⬅️ Назад']]).resize());
      return;
    }
    if(text.startsWith('add ')){
      const num = parseInt(text.split(' ')[1],10)-1;
      const firstCat = Object.keys(CATALOG.categories)[0] || null;
      if(firstCat===null) return ctx.reply(lang==='ru'?'Каталог пуст':'Catalog empty');
      const items = CATALOG.categories[firstCat] || [];
      const item = items[num]; if(!item) return ctx.reply(lang==='ru'?'Неверный номер':'Invalid number');
      const db = readDB(); db.carts[uid] = db.carts[uid]||[]; db.carts[uid].push({item:item, qty:1}); writeDB(db); return ctx.reply(lang==='ru'?'Добавлено в корзину':'Added to cart');
    }
    if(text === '🧾 Корзина'){
      const db = readDB(); const cart = db.carts[String(ctx.from.id)] || [];
      if(!cart.length) return ctx.reply(lang==='ru'?'Ваша корзина пуста':'Your cart is empty');
      let sum = 0; let out = (lang==='ru'?'Ваша корзина:\\n\\n':'Your cart:\\n\\n');
      cart.forEach((c,i)=>{ const title = typeof c.item.title==='object' ? (c.item.title[lang]||c.item.title['ru']) : c.item.title; out += `${i+1}. ${title} — ${c.item.price}₽ x${c.qty}\\n`; sum+=c.item.price*c.qty; });
      out += `\\n${lang==='ru'?'Итого':'Total'}: ${sum}₽\\n\\n${lang==='ru'?'Оплатить: отправьте "pay"':'To pay: send "pay"'}`;
      await ctx.reply(out);
      return;
    }
    if(text === 'pay' || text === 'оплатить'){
      const db = readDB(); const cart = db.carts[uid] || [];
      if(!cart.length) return ctx.reply(lang==='ru'?'Корзина пуста':'Cart empty');
      const sum = cart.reduce((s,c)=>s+c.item.price*c.qty,0);
      const order = {id: Date.now(), userId: uid, cart, sum, status:'pending', lang};
      db.orders.push(order); db.carts[uid]=[]; writeDB(db);
      await ctx.reply((lang==='ru'?`Заказ #${order.id} создан. Сумма: ${sum}₽. Свяжемся для оплаты.`:`Order #${order.id} created. Sum: ${sum}. We'll contact you for payment.`));
      // send admin notification
      if(ADMIN_ID){ try{ await ctx.telegram.sendMessage(ADMIN_ID, `New order #${order.id} — ${sum}₽`); }catch(e){ console.error('admin notify', e); } }
      return;
    }
    // fallback
    return ctx.reply(lang==='ru'?'Не понял. Используйте меню.':'I did not understand. Use the menu.');
  });
  // launch bot (polling unless webhook settings present)
  if(process.env.WEBHOOK_URL && process.env.WEBHOOK_PATH){
    bot.launch({webhook:{domain:process.env.WEBHOOK_URL, hookPath:process.env.WEBHOOK_PATH}}).then(()=>console.log('Webhook bot launched')).catch(e=>console.error(e));
  } else {
    bot.launch().then(()=>console.log('Bot polling started')).catch(e=>console.error(e));
  }
}
