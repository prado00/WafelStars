'use strict';
// Telegram bot: main menu, balance in Telegram Stars, gifts, Premium, reviews, giveaways, support...
const crypto = require('crypto');
const L = require('./lib/logic');

function setup(bot, { webAppUrl, store }) {
  const env = process.env;
  const ADMINS = L.parseAdminIds(env.ADMIN_IDS);
  const SUPPORT = (env.SUPPORT_USERNAME || '').replace(/^@/, '');
  const BOT_USERNAME = (env.BOT_USERNAME || '').replace(/^@/, '');
  const RATE_RUB = Number(env.STAR_PRICE_RUB) || 0;          // price of 1 Star in rubles (set by you, optional)
  const PAYMENTS = env.PAYMENTS_ENABLED === '1';             // real Stars top-ups, OFF by default
  const MARKUP = Number(env.GIFT_MARKUP_PERCENT) || 0;       // your margin on gifts / Premium, in percent
  const REF_PERCENT = Number(env.REF_PERCENT) || 0;          // referral bonus on top-ups, in percent
  const TOPUPS = (env.TOPUP_OPTIONS || '50,100,250,500,1000').split(',').map(s => parseInt(s, 10)).filter(n => n > 0 && n <= 10000);
  const PLANS = { 3: 1000, 6: 1500, 12: 2500 };              // Telegram's fixed Premium prices in Stars
  const awaiting = new Map();                                 // userId -> what the bot waits for (calc / support / review)

  const api = (method, payload) => bot.telegram.callApi(method, payload);
  const B = (text, data) => ({ text, callback_data: data });
  const BACK = [B('⬅️ В меню', 'menu')];
  const iso = () => new Date().toISOString();
  const uuid = () => crypto.randomUUID();
  const isAdmin = ctx => ADMINS.has(String(ctx.from && ctx.from.id));

  const MENU = [
    [B('⭐ Купить звёзды', 'buy_stars'), B('🏷 Продать звёзды', 'sell_stars')],
    [B('⏰ Аренда NFT', 'nft_rent'), B('🏷 Купить/Продать NFT', 'nft')],
    [B('🎁 Купить обычный подарок', 'gifts'), B('💎 Премиум', 'premium')],
    [B('🎮 Игры', 'games'), B('💰 Пополнить баланс', 'topup')],
    [B('👤 Профиль', 'profile'), B('🎧 Поддержка', 'support')],
    [B('🧮 Калькулятор', 'calc'), B('💬 Отзывы', 'reviews')],
    [B('ℹ️ Информация', 'info'), B('🎉 Розыгрыши', 'giveaways')],
    [B('🤝 Создать партнёрского бота', 'partner')],
    [B('🏆 Топ клиентов', 'top')],
  ];

  // ---------- helpers ----------
  function ensureUser(db, from) {
    const id = String(from.id);
    const u = (db.users[id] = db.users[id] || {});
    u.id = id;
    u.username = from.username || u.username || null;
    u.first_name = from.first_name || u.first_name || 'Collector';
    u.balance = u.balance || 0;
    u.spent = u.spent || 0;
    u.refs = u.refs || 0;
    u.createdAt = u.createdAt || iso();
    return u;
  }

  async function show(ctx, text, rows) {
    const extra = { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: rows } };
    if (ctx.callbackQuery) {
      try { await ctx.editMessageText(text, extra); return; }
      catch (e) { if (/not modified/i.test((e && e.message) || '')) return; }
    }
    await ctx.reply(text, extra);
  }

  // Answers the button press first (stops the spinner), then runs the handler safely
  function act(trigger, fn) {
    bot.action(trigger, async ctx => {
      try { await ctx.answerCbQuery(); } catch {}
      try { await fn(ctx); }
      catch (e) {
        console.error('Action error:', e);
        try { await ctx.reply('⚠️ Что-то пошло не так. Попробуйте ещё раз.'); } catch {}
      }
    });
  }

  async function notifyAdmins(text) {
    for (const id of ADMINS) { try { await bot.telegram.sendMessage(id, text); } catch {} }
  }

  function refLink(id) { return BOT_USERNAME ? `https://t.me/${BOT_USERNAME}?start=ref_${id}` : null; }

  async function sendMenu(ctx) {
    const c = L.counters(store.readDB());
    await show(ctx,
      '<b>Добро пожаловать!</b>\n' +
      '💎 Здесь можно пополнить баланс в Telegram Stars и потратить его на подарки и Telegram Premium.\n\n' +
      'С помощью нашего сервиса:\n' +
      `⭐ Звёзд зачислено: ${L.num(c.stars)}\n` +
      `🎁 Подарков отправлено: ${L.num(c.gifts)}\n` +
      `💎 Premium подарено: ${L.num(c.premiums)}\n\n` +
      'Выберите действие 👇', MENU);
  }

  // Deducts the price, runs delivery, and gives the money back if delivery fails.
  async function spendAndDeliver(ctx, { price, type, label, deliver }) {
    const id = String(ctx.from.id);
    const db = store.readDB();
    const u = ensureUser(db, ctx.from);
    if (u.balance < price) { store.writeDB(db); return { ok: false, reason: 'balance', balance: u.balance }; }
    u.balance -= price;
    store.writeDB(db);
    try {
      await deliver();
    } catch (e) {
      const d2 = store.readDB();
      ensureUser(d2, ctx.from).balance += price;
      store.writeDB(d2);
      notifyAdmins(`⚠️ Не удалось выдать «${label}» пользователю ${id}. Баланс возвращён.\nОшибка: ${e && e.message}`);
      return { ok: false, reason: 'delivery' };
    }
    const d3 = store.readDB();
    const u3 = ensureUser(d3, ctx.from);
    u3.spent += price;
    d3.tx.unshift({ id: uuid(), userId: id, type, stars: price, label, at: iso() });
    store.writeDB(d3);
    return { ok: true, balance: u3.balance };
  }

  async function purchaseResult(ctx, r, okText, backRows) {
    if (r.ok) return show(ctx, `✅ ${okText}\n\nОстаток на балансе: ${L.num(r.balance)} ⭐`, backRows);
    if (r.reason === 'balance') {
      return show(ctx, `Недостаточно средств. На балансе: ${L.num(r.balance)} ⭐`, [[B('💰 Пополнить баланс', 'topup')], ...backRows]);
    }
    return show(ctx, '⚠️ Не удалось выполнить покупку. Деньги возвращены на баланс. Попробуйте позже или напишите в поддержку.', backRows);
  }

  // ---------- gifts cache ----------
  let giftCache = { at: 0, list: [] };
  async function getGifts() {
    if (Date.now() - giftCache.at < 60000 && giftCache.list.length) return giftCache.list;
    const r = await api('getAvailableGifts', {});
    const list = ((r && r.gifts) || []).filter(g => g.remaining_count !== 0).sort((a, b) => a.star_count - b.star_count);
    giftCache = { at: Date.now(), list };
    return list;
  }

  // ---------- commands ----------
  bot.start(async ctx => {
    const db = store.readDB();
    const existed = !!(db.users[String(ctx.from.id)] && db.users[String(ctx.from.id)].createdAt);
    const u = ensureUser(db, ctx.from);
    const m = /^ref_(\d+)$/.exec((ctx.message.text || '').split(/\s+/)[1] || '');
    if (!existed && m && m[1] !== u.id && db.users[m[1]]) {
      u.referredBy = m[1];
      db.users[m[1]].refs = (db.users[m[1]].refs || 0) + 1;
    }
    store.writeDB(db);
    await sendMenu(ctx);
  });
  bot.command('menu', sendMenu);
  bot.command('market', ctx => ctx.reply('Открыть маркетплейс подарков (демо):', { reply_markup: { inline_keyboard: [[{ text: 'Открыть Mini App', web_app: { url: webAppUrl } }]] } }));
  bot.help(ctx => ctx.reply('/start или /menu — главное меню\n/market — маркетплейс (демо)\n/support — поддержка\n/paysupport — вопросы по оплате\n/terms — условия'));
  bot.command('terms', ctx => ctx.reply('Условия: баланс в Telegram Stars тратится на подарки и Premium внутри бота. Неиспользованный баланс можно вернуть через поддержку. Платежи проходят через Telegram.'));
  bot.command('support', ctx => ctx.reply(SUPPORT ? `Поддержка: @${SUPPORT}` : 'Откройте /menu → «Поддержка» и напишите сообщение.'));
  bot.command('paysupport', ctx => ctx.reply(SUPPORT ? `Вопросы по оплате и возвраты: @${SUPPORT}. Укажите ваш ID: ${ctx.from.id}.` : 'Вопросы по оплате: откройте /menu → «Поддержка» и опишите проблему.'));

  // ---------- main menu sections ----------
  act('menu', sendMenu);

  act('buy_stars', ctx => show(ctx,
    '<b>⭐ Купить звёзды</b>\nTelegram не позволяет ботам зачислять Stars на личный баланс пользователя. ' +
    'Поэтому звёзды зачисляются на <b>баланс бота</b>: его можно потратить на подарки и Premium прямо здесь.\n\n' +
    'Чтобы пополнить личный баланс Stars, используйте официальный способ в Telegram (@PremiumBot).',
    [[B('💰 Пополнить баланс бота', 'topup')], [{ text: 'Открыть @PremiumBot', url: 'https://t.me/PremiumBot' }], BACK]));

  act('sell_stars', ctx => show(ctx,
    '<b>🏷 Продать звёзды</b>\nПродажа звёзд за деньги в этом боте пока не поддерживается.\n' +
    'Неиспользованный баланс можно вернуть через поддержку.',
    [[B('🎧 Написать в поддержку', 'support')], BACK]));

  act('nft_rent', ctx => show(ctx, '<b>⏰ Аренда NFT</b>\nЭта функция в разработке.', [BACK]));

  act('nft', ctx => show(ctx,
    '<b>🏷 Купить/Продать NFT</b>\nДемо-маркетплейс подарков. Это тестовые данные: настоящая передача NFT пока не подключена.',
    [[{ text: 'Открыть маркетплейс', web_app: { url: webAppUrl } }], BACK]));

  act('gifts', async ctx => {
    let list;
    try { list = await getGifts(); } catch { return show(ctx, '🎁 Не удалось загрузить список подарков. Попробуйте позже.', [BACK]); }
    if (!list.length) return show(ctx, '🎁 Сейчас нет доступных подарков.', [BACK]);
    const shown = list.slice(0, 20);
    const rows = [];
    for (let i = 0; i < shown.length; i += 2) {
      rows.push(shown.slice(i, i + 2).map(g => B(`${(g.sticker && g.sticker.emoji) || '🎁'} ${L.priceWithMarkup(g.star_count, MARKUP)} ⭐`, `gift:${g.id}`)));
    }
    rows.push([B('💰 Пополнить баланс', 'topup')], BACK);
    await show(ctx, '<b>🎁 Обычные подарки</b>\nПодарок придёт вам в Telegram. Оплата — с баланса бота.\n\nВыберите подарок:', rows);
  });

  act(/^gift:(\w+)$/, async ctx => {
    const g = (await getGifts()).find(x => x.id === ctx.match[1]);
    if (!g) return show(ctx, 'Этот подарок больше недоступен.', [[B('⬅️ К подаркам', 'gifts')]]);
    const price = L.priceWithMarkup(g.star_count, MARKUP);
    const bal = (store.readDB().users[String(ctx.from.id)] || {}).balance || 0;
    await show(ctx, `<b>${(g.sticker && g.sticker.emoji) || '🎁'} Подарок</b>\nЦена: ${L.num(price)} ⭐\nВаш баланс: ${L.num(bal)} ⭐`,
      [[B(`Купить за ${L.num(price)} ⭐`, `giftbuy:${g.id}`)], [B('⬅️ К подаркам', 'gifts')]]);
  });

  act(/^giftbuy:(\w+)$/, async ctx => {
    const g = (await getGifts()).find(x => x.id === ctx.match[1]);
    if (!g) return show(ctx, 'Этот подарок больше недоступен.', [[B('⬅️ К подаркам', 'gifts')]]);
    const price = L.priceWithMarkup(g.star_count, MARKUP);
    const r = await spendAndDeliver(ctx, {
      price, type: 'gift', label: `Подарок ${g.id}`,
      deliver: () => api('sendGift', { user_id: ctx.from.id, gift_id: g.id, text: 'Подарок из WafelStars' }),
    });
    await purchaseResult(ctx, r, 'Подарок отправлен! Проверьте его в Telegram.', [[B('🎁 Ещё подарок', 'gifts')], BACK]);
  });

  act('premium', ctx => show(ctx,
    '<b>💎 Telegram Premium</b>\nПодарочная подписка на выбранный срок. Оплата — с баланса бота.',
    [...Object.entries(PLANS).map(([m, base]) => [B(`${m} мес. — ${L.num(L.priceWithMarkup(base, MARKUP))} ⭐`, `prem:${m}`)]), BACK]));

  act(/^prem:(3|6|12)$/, async ctx => {
    const m = ctx.match[1];
    const price = L.priceWithMarkup(PLANS[m], MARKUP);
    const bal = (store.readDB().users[String(ctx.from.id)] || {}).balance || 0;
    await show(ctx, `<b>💎 Premium на ${m} мес.</b>\nЦена: ${L.num(price)} ⭐\nВаш баланс: ${L.num(bal)} ⭐`,
      [[B(`Купить за ${L.num(price)} ⭐`, `prembuy:${m}`)], [B('⬅️ Назад', 'premium')]]);
  });

  act(/^prembuy:(3|6|12)$/, async ctx => {
    const m = Number(ctx.match[1]);
    const price = L.priceWithMarkup(PLANS[m], MARKUP);
    const r = await spendAndDeliver(ctx, {
      price, type: 'premium', label: `Premium ${m} мес.`,
      // Telegram requires the exact base price in star_count (your margin is only charged to the buyer)
      deliver: () => api('giftPremiumSubscription', { user_id: ctx.from.id, month_count: m, star_count: PLANS[m], text: 'Premium из WafelStars' }),
    });
    await purchaseResult(ctx, r, `Premium на ${m} мес. подарен! Проверьте в Telegram.`, [BACK]);
  });

  act('games', ctx => show(ctx,
    '<b>🎮 Игры</b>\nБесплатные игры без ставок. Выберите:',
    [[B('🎲', 'game:🎲'), B('🎯', 'game:🎯'), B('🏀', 'game:🏀')], [B('⚽', 'game:⚽'), B('🎳', 'game:🎳'), B('🎰', 'game:🎰')], BACK]));

  act(/^game:(.+)$/, async ctx => {
    await api('sendDice', {
      chat_id: ctx.chat.id, emoji: ctx.match[1],
      reply_markup: { inline_keyboard: [[B('🔁 Ещё раз', `game:${ctx.match[1]}`)], [B('🎮 Игры', 'games')]] },
    });
  });

  act('topup', async ctx => {
    if (!PAYMENTS) {
      return show(ctx, '<b>💰 Пополнить баланс</b>\nПополнение временно недоступно: бот работает в тестовом режиме.', [BACK]);
    }
    const rows = [];
    for (let i = 0; i < TOPUPS.length; i += 2) rows.push(TOPUPS.slice(i, i + 2).map(n => B(`${L.num(n)} ⭐`, `topup:${n}`)));
    rows.push(BACK);
    await show(ctx, '<b>💰 Пополнить баланс</b>\nВыберите сумму. Оплата проходит в Telegram Stars.', rows);
  });

  act(/^topup:(\d+)$/, async ctx => {
    const n = Number(ctx.match[1]);
    if (!PAYMENTS || !TOPUPS.includes(n)) return show(ctx, 'Пополнение сейчас недоступно.', [BACK]);
    await api('sendInvoice', {
      chat_id: ctx.chat.id,
      title: `Пополнение на ${n} ⭐`,
      description: 'Зачисление на баланс бота в Telegram Stars',
      payload: `topup:${ctx.from.id}:${n}`,
      provider_token: '',
      currency: 'XTR',
      prices: [{ label: `${n} ⭐`, amount: n }],
    });
  });

  act('profile', async ctx => {
    const db = store.readDB();
    const u = ensureUser(db, ctx.from);
    store.writeDB(db);
    const mine = db.tx.filter(t => t.userId === u.id && (t.type === 'gift' || t.type === 'premium')).length;
    const link = refLink(u.id);
    await show(ctx,
      `<b>👤 Профиль</b>\nID: <code>${u.id}</code>\nИмя: ${L.esc(u.first_name)}${u.username ? ` (@${L.esc(u.username)})` : ''}\n\n` +
      `💰 Баланс: ${L.num(u.balance)} ⭐\n🧾 Потрачено: ${L.num(u.spent)} ⭐\n🎁 Покупок: ${mine}\n👥 Приглашено: ${u.refs}` +
      (link ? `\n\n🔗 Ваша реферальная ссылка:\n${L.esc(link)}` : ''),
      [[B('💰 Пополнить', 'topup'), B('🧾 История', 'history')], BACK]);
  });

  act('history', async ctx => {
    const id = String(ctx.from.id);
    const rows = store.readDB().tx.filter(t => t.userId === id).slice(0, 10);
    const kind = { topup: 'Пополнение', gift: 'Подарок', premium: 'Premium', refund: 'Возврат', grant: 'Начисление', ref: 'Реф. бонус' };
    const text = rows.length
      ? rows.map(t => `${t.at.slice(0, 10)} · ${kind[t.type] || t.type} · ${L.num(t.stars)} ⭐`).join('\n')
      : 'Операций пока нет.';
    await show(ctx, `<b>🧾 Последние операции</b>\n${text}`, [[B('⬅️ В профиль', 'profile')], BACK]);
  });

  act('support', async ctx => {
    awaiting.set(String(ctx.from.id), { type: 'support', at: Date.now() });
    await show(ctx, '<b>🎧 Поддержка</b>\nНапишите ваше сообщение одним текстом — оно будет передано администратору.' +
      (SUPPORT ? `\nИли напишите напрямую: @${SUPPORT}` : ''), [BACK]);
  });

  act('calc', async ctx => {
    awaiting.set(String(ctx.from.id), { type: 'calc', at: Date.now() });
    await show(ctx, '<b>🧮 Калькулятор</b>\nВведите количество звёзд (например, 500):', [BACK]);
  });

  act('info', ctx => show(ctx,
    '<b>ℹ️ Информация</b>\n• Баланс бота пополняется в Telegram Stars.\n• С баланса можно купить подарки и Telegram Premium — они приходят вам в Telegram.\n' +
    '• Неиспользованный баланс можно вернуть через поддержку.\n• Вопросы по оплате: /paysupport. Условия: /terms.',
    [BACK]));

  act('top', async ctx => {
    const top = L.topClients(store.readDB(), 10);
    const text = top.length ? top.map((u, i) => `${L.medal(i)} ${L.esc(L.shortName(u))} — ${L.num(u.spent)} ⭐`).join('\n') : 'Пока никого нет. Станьте первым!';
    await show(ctx, `<b>🏆 Топ клиентов</b>\n${text}`, [BACK]);
  });

  act('partner', async ctx => {
    const db = store.readDB();
    const u = ensureUser(db, ctx.from);
    store.writeDB(db);
    const link = refLink(u.id);
    await show(ctx,
      '<b>🤝 Партнёрская программа</b>\nПриглашайте друзей по своей ссылке.' +
      (REF_PERCENT > 0 ? ` Вы получаете ${REF_PERCENT}% от их пополнений на баланс.` : '') +
      `\n\n👥 Приглашено: ${u.refs}` + (link ? `\n🔗 ${L.esc(link)}` : '') +
      '\n\nОтдельные партнёрские боты пока в разработке.', [BACK]);
  });

  // ---------- reviews ----------
  act('reviews', async ctx => {
    const list = store.readDB().reviews.slice(0, 5);
    const text = list.length
      ? list.map(r => `${'⭐'.repeat(r.rating)} ${L.esc(r.name)}\n${L.esc(r.text)}`).join('\n\n')
      : 'Пока нет отзывов.';
    await show(ctx, `<b>💬 Отзывы</b>\n\n${text}`, [[B('✍️ Оставить отзыв', 'rev_new')], BACK]);
  });
  act('rev_new', ctx => show(ctx, 'Оцените сервис:', [[1, 2, 3, 4, 5].map(n => B('⭐'.repeat(n), `rev_rate:${n}`))]));
  act(/^rev_rate:([1-5])$/, async ctx => {
    awaiting.set(String(ctx.from.id), { type: 'review', rating: Number(ctx.match[1]), at: Date.now() });
    await show(ctx, 'Напишите текст отзыва (до 500 символов):', [BACK]);
  });

  // ---------- giveaways ----------
  act('giveaways', async ctx => {
    const gw = store.readDB().giveaways.find(g => g.status === 'active');
    if (!gw) return show(ctx, '<b>🎉 Розыгрыши</b>\nСейчас нет активных розыгрышей.', [BACK]);
    const joined = gw.participants.includes(String(ctx.from.id));
    await show(ctx, `<b>🎉 Розыгрыш</b>\nПриз: ${L.esc(gw.prize)}\nУчастников: ${gw.participants.length}` + (joined ? '\n\n✅ Вы участвуете' : ''),
      [...(joined ? [] : [[B('Участвовать', `gw_join:${gw.id}`)]]), BACK]);
  });
  act(/^gw_join:([\w-]+)$/, async ctx => {
    const db = store.readDB();
    const gw = db.giveaways.find(g => g.id === ctx.match[1] && g.status === 'active');
    if (!gw) return show(ctx, 'Розыгрыш уже завершён.', [BACK]);
    const id = String(ctx.from.id);
    if (!gw.participants.includes(id)) { gw.participants.push(id); store.writeDB(db); }
    await show(ctx, `✅ Вы участвуете в розыгрыше!\nПриз: ${L.esc(gw.prize)}\nУчастников: ${gw.participants.length}`, [BACK]);
  });

  // ---------- payments ----------
  bot.on('pre_checkout_query', async ctx => {
    const q = ctx.preCheckoutQuery;
    const m = /^topup:(\d+):(\d+)$/.exec(q.invoice_payload || '');
    const ok = PAYMENTS && m && m[1] === String(q.from.id) && q.currency === 'XTR' && Number(m[2]) === q.total_amount;
    await api('answerPreCheckoutQuery', ok
      ? { pre_checkout_query_id: q.id, ok: true }
      : { pre_checkout_query_id: q.id, ok: false, error_message: 'Оплата сейчас недоступна. Попробуйте позже.' });
  });

  async function onPayment(ctx) {
    const sp = ctx.message.successful_payment;
    const m = /^topup:(\d+):(\d+)$/.exec(sp.invoice_payload || '');
    if (!m || sp.currency !== 'XTR' || m[1] !== String(ctx.from.id) || Number(m[2]) !== sp.total_amount) {
      return notifyAdmins(`⚠️ Неожиданный платёж от ${ctx.from.id}: ${sp.total_amount} ${sp.currency}, payload «${sp.invoice_payload}», charge ${sp.telegram_payment_charge_id}. Зачисление не выполнено.`);
    }
    const stars = sp.total_amount;
    const db = store.readDB();
    if (db.tx.some(t => t.chargeId === sp.telegram_payment_charge_id)) return; // already credited
    const u = ensureUser(db, ctx.from);
    u.balance += stars;
    db.tx.unshift({ id: uuid(), userId: u.id, type: 'topup', stars, chargeId: sp.telegram_payment_charge_id, at: iso() });
    const ref = u.referredBy && db.users[u.referredBy];
    const bonus = ref ? Math.floor(stars * REF_PERCENT / 100) : 0;
    if (ref && bonus > 0) {
      ref.balance = (ref.balance || 0) + bonus;
      db.tx.unshift({ id: uuid(), userId: ref.id, type: 'ref', stars: bonus, at: iso() });
    }
    store.writeDB(db);
    await ctx.reply(`✅ Баланс пополнен на ${L.num(stars)} ⭐\nТекущий баланс: ${L.num(u.balance)} ⭐`, { reply_markup: { inline_keyboard: [[B('🎁 Купить подарок', 'gifts'), B('💎 Premium', 'premium')], BACK] } });
    notifyAdmins(`💰 Пополнение ${stars} ⭐ от ${u.id} (${u.first_name}). charge: ${sp.telegram_payment_charge_id}`);
  }

  // ---------- admin commands ----------
  const arg = ctx => (ctx.message.text || '').replace(/^\/\S+\s*/, '').trim();

  bot.command('grant', async ctx => { // /grant <userId> <stars>  — manual credit (for testing / compensation)
    if (!isAdmin(ctx)) return;
    const [id, n] = arg(ctx).split(/\s+/);
    const stars = L.parsePositiveInt(n, 1000000);
    const db = store.readDB();
    if (!/^\d+$/.test(id || '') || !stars || !db.users[id]) return ctx.reply('Формат: /grant <ID пользователя> <звёзды>. Пользователь должен хотя бы раз открыть бота.');
    db.users[id].balance = (db.users[id].balance || 0) + stars;
    db.tx.unshift({ id: uuid(), userId: id, type: 'grant', stars, at: iso() });
    store.writeDB(db);
    await ctx.reply(`Начислено ${stars} ⭐ пользователю ${id}.`);
  });

  bot.command('refund', async ctx => { // /refund <charge_id>  — returns Stars to the user's Telegram balance
    if (!isAdmin(ctx)) return;
    const chargeId = arg(ctx);
    const t = store.readDB().tx.find(x => x.type === 'topup' && x.chargeId === chargeId);
    if (!t) return ctx.reply('Платёж не найден. Формат: /refund <charge_id>');
    if (t.refunded) return ctx.reply('Этот платёж уже возвращён.');
    try { await api('refundStarPayment', { user_id: Number(t.userId), telegram_payment_charge_id: chargeId }); }
    catch (e) { return ctx.reply(`Ошибка возврата: ${e && e.message}`); }
    const db = store.readDB();
    const t2 = db.tx.find(x => x.type === 'topup' && x.chargeId === chargeId);
    t2.refunded = true;
    if (db.users[t2.userId]) db.users[t2.userId].balance = (db.users[t2.userId].balance || 0) - t2.stars;
    db.tx.unshift({ id: uuid(), userId: t2.userId, type: 'refund', stars: t2.stars, at: iso() });
    store.writeDB(db);
    const bal = db.users[t2.userId] ? db.users[t2.userId].balance : 0;
    await ctx.reply(`Возвращено ${t2.stars} ⭐ пользователю ${t2.userId}. Баланс в боте теперь: ${bal}${bal < 0 ? ' (отрицательный: часть уже была потрачена)' : ''}.`);
  });

  bot.command('reply', async ctx => { // /reply <userId> <text>
    if (!isAdmin(ctx)) return;
    const m = /^(\d+)\s+([\s\S]+)$/.exec(arg(ctx));
    if (!m) return ctx.reply('Формат: /reply <ID пользователя> <текст>');
    try { await bot.telegram.sendMessage(m[1], `🎧 Ответ поддержки:\n${m[2]}`); await ctx.reply('Отправлено.'); }
    catch (e) { await ctx.reply(`Не удалось отправить: ${e && e.message}`); }
  });

  bot.command('giveaway_new', async ctx => { // /giveaway_new <prize>
    if (!isAdmin(ctx)) return;
    const prize = arg(ctx).slice(0, 200);
    if (!prize) return ctx.reply('Формат: /giveaway_new <описание приза>');
    const db = store.readDB();
    db.giveaways.forEach(g => { if (g.status === 'active') g.status = 'finished'; });
    db.giveaways.unshift({ id: uuid(), prize, status: 'active', participants: [], createdAt: iso() });
    store.writeDB(db);
    await ctx.reply(`Розыгрыш создан: ${prize}\nУчастники нажимают «Розыгрыши» в меню. Завершить: /giveaway_draw`);
  });

  bot.command('giveaway_draw', async ctx => {
    if (!isAdmin(ctx)) return;
    const db = store.readDB();
    const gw = db.giveaways.find(g => g.status === 'active');
    if (!gw) return ctx.reply('Активного розыгрыша нет.');
    gw.status = 'finished';
    gw.winner = gw.participants.length ? gw.participants[crypto.randomInt(gw.participants.length)] : null;
    store.writeDB(db);
    if (!gw.winner) return ctx.reply('Розыгрыш завершён: участников не было.');
    try { await bot.telegram.sendMessage(gw.winner, `🎉 Вы выиграли в розыгрыше: ${gw.prize}! Напишите в поддержку, чтобы получить приз.`); } catch {}
    await ctx.reply(`Победитель: ${gw.winner} (${(db.users[gw.winner] || {}).first_name || '—'}). Приз: ${gw.prize}. Участников: ${gw.participants.length}. Ему отправлено уведомление.`);
  });

  bot.command('delreview', async ctx => { // /delreview <id>
    if (!isAdmin(ctx)) return;
    const db = store.readDB();
    const before = db.reviews.length;
    db.reviews = db.reviews.filter(r => r.id !== arg(ctx));
    store.writeDB(db);
    await ctx.reply(before === db.reviews.length ? 'Отзыв не найден.' : 'Отзыв удалён.');
  });

  bot.command('stats', async ctx => {
    if (!isAdmin(ctx)) return;
    const db = store.readDB();
    const users = Object.values(db.users);
    const c = L.counters(db);
    await ctx.reply(`Пользователей: ${users.length}\nСумма балансов: ${users.reduce((s, u) => s + (u.balance || 0), 0)} ⭐\nПополнено: ${c.stars} ⭐\nПодарков: ${c.gifts}, Premium: ${c.premiums}\nОтзывов: ${db.reviews.length}\nПлатежи: ${PAYMENTS ? 'включены' : 'выключены'}`);
  });

  // ---------- text messages (payments, support, calculator, reviews) ----------
  bot.on('message', async (ctx, next) => {
    const m = ctx.message;
    if (m.successful_payment) return onPayment(ctx);
    if (!ctx.chat || ctx.chat.type !== 'private') return next();
    const id = String(ctx.from.id);
    const st = awaiting.get(id);
    if (!st || Date.now() - st.at > 10 * 60 * 1000) { awaiting.delete(id); return next(); }
    if (!m.text || m.text.startsWith('/')) return next();

    if (st.type === 'calc') {
      const n = L.parsePositiveInt(m.text);
      if (!n) return ctx.reply('Введите целое число, например 500.');
      awaiting.delete(id);
      const cost = RATE_RUB ? `≈ ${(n * RATE_RUB).toFixed(2)} ₽` : 'курс в рублях пока не настроен администратором';
      return ctx.reply(`🧮 ${L.num(n)} ⭐ ${RATE_RUB ? cost : `— ${cost}`}`, { reply_markup: { inline_keyboard: [[B('🧮 Ещё раз', 'calc')], BACK] } });
    }

    if (st.type === 'support') {
      awaiting.delete(id);
      if (!ADMINS.size) return ctx.reply(SUPPORT ? `Напишите напрямую: @${SUPPORT}` : 'Поддержка пока не настроена.');
      await notifyAdmins(`📩 Поддержка от ${m.from.first_name || ''} ${m.from.username ? '@' + m.from.username : ''} (ID ${id}):\n\n${m.text}\n\nОтветить: /reply ${id} текст`);
      return ctx.reply('✅ Сообщение отправлено. Мы ответим здесь же.', { reply_markup: { inline_keyboard: [BACK] } });
    }

    if (st.type === 'review') {
      const text = m.text.trim();
      if (text.length < 3 || text.length > 500) return ctx.reply('Отзыв должен быть от 3 до 500 символов.');
      awaiting.delete(id);
      const db = store.readDB();
      const u = ensureUser(db, ctx.from);
      const last = db.reviews.find(r => r.userId === id);
      if (last && Date.now() - new Date(last.at).getTime() < 24 * 3600 * 1000) {
        return ctx.reply('Отзыв можно оставлять не чаще раза в сутки.', { reply_markup: { inline_keyboard: [BACK] } });
      }
      db.reviews.unshift({ id: uuid().slice(0, 8), userId: id, name: L.shortName(u), rating: st.rating, text, at: iso() });
      store.writeDB(db);
      return ctx.reply('Спасибо за отзыв! 💜', { reply_markup: { inline_keyboard: [[B('💬 Все отзывы', 'reviews')], BACK] } });
    }
    return next();
  });
}

module.exports = { setup };
