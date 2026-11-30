const tg=window.Telegram?.WebApp;tg?.ready();tg?.expand();
const demoUser=String(tg?.initDataUnsafe?.user?.id||'demo-1001');
const headers={'Content-Type':'application/json','X-Demo-User':demoUser};if(tg?.initData)headers['X-Telegram-Init-Data']=tg.initData;
let catalog=[],listings=[],favorites=[],tab='market',filter='all';
const $=id=>document.getElementById(id);
function toast(msg){$('toast').textContent=msg;$('toast').classList.add('show');setTimeout(()=>$('toast').classList.remove('show'),2300)}
async function api(url,opts={}){const r=await fetch(url,{...opts,headers:{...headers,...opts.headers}});const d=await r.json();if(!r.ok)throw Error(d.error||'Request failed');return d}
async function init(){
 // Public data first: the catalog must show even if Telegram sign-in is unavailable (e.g. opened in a normal browser)
 try{const [c,m]=await Promise.all([api('/api/catalog'),api('/api/market')]);catalog=c.items;listings=m}catch(e){toast(e.message);return}
 try{const me=await api('/api/me');favorites=me.favorites||[]}catch(e){toast(tg?.initData?e.message:'Open this app inside Telegram to sign in')}
 render();
}
function render(){const title=tab==='market'?'Popular gifts':tab==='listed'?'My listings':tab==='favorites'?'Favorites':'Your profile';$('sectionTitle').textContent=title;$('grid').innerHTML='';
$('sort').style.display=tab==='profile'?'none':'';
if(tab==='profile'){const u=tg?.initDataUnsafe?.user||{first_name:'Demo collector',username:'demo_collector'};$('grid').innerHTML=`<div class="empty"><div style="font-size:44px;margin-bottom:12px">◉</div><h3>${esc(u.first_name||'Collector')}</h3><p>@${esc(u.username||'telegram_user')}</p><div class="profileStats"><div class="stat"><b>${favorites.length}</b><small>FAVORITES</small></div><div class="stat"><b>${listings.filter(x=>x.sellerId===demoUser&&x.status==='active').length}</b><small>ACTIVE LISTINGS</small></div></div><p style="margin-top:20px">Telegram gifts marketplace starter.<br>Demo data only — no real transactions.</p></div>`;return}
let items=tab==='listed'?listings.filter(x=>x.sellerId===demoUser&&x.status==='active').map(x=>({...x,emoji:x.emoji||'🎁'})):tab==='favorites'?catalog.filter(x=>favorites.includes(x.id)):catalog.slice();
const q=$('search').value.toLowerCase().trim();items=items.filter(x=>(x.name+' '+(x.collection||'')).toLowerCase().includes(q));
if(filter==='low')items=items.filter(x=>x.price<15);if(filter==='rare')items=items.filter(x=>x.price>=30);
const sort=$('sort').value;if(sort==='low')items.sort((a,b)=>a.price-b.price);if(sort==='high')items.sort((a,b)=>b.price-a.price);
if(!items.length){$('grid').innerHTML='<div class="empty">Nothing here yet.</div>';return}
items.forEach(x=>{const isListing=!!x.listingId||!!x.sellerId;const giftId=x.giftId||x.id;$('grid').insertAdjacentHTML('beforeend',`<article class="card"><div class="art"><span class="tag">${isListing?'USER LISTING':'COLLECTIBLE'}</span><button class="heart ${favorites.includes(giftId)?'on':''}" data-heart="${giftId}">${favorites.includes(giftId)?'♥':'♡'}</button><span>${x.emoji||x.image||'🎁'}</span></div><div class="cardBody"><small>${esc(x.collection||'Telegram Gifts')}</small><h3>${esc(x.name)}</h3><div class="priceRow"><div class="price">${Number(x.price).toLocaleString()} <span>TON</span></div><button class="buy" data-buy="${x.id}" data-listing="${isListing?'1':'0'}">View</button></div></div></article>`)})
}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
$('grid').addEventListener('click',async e=>{const h=e.target.closest('[data-heart]');if(h){try{const d=await api('/api/favorite',{method:'POST',body:JSON.stringify({giftId:h.dataset.heart})});favorites=d.favorites;render()}catch(e){toast(e.message)}return}
const b=e.target.closest('[data-buy]');if(b){const isListing=b.dataset.listing==='1';const item=isListing?listings.find(x=>x.id===b.dataset.buy):catalog.find(x=>x.id===b.dataset.buy);if(!item)return;openGift(item,isListing)}});
function openGift(item,isListing){const d=$('modal');$('modalBody').innerHTML=`<div class="modalEmoji">${item.emoji||item.image||'🎁'}</div><h2 class="modalTitle">${esc(item.name)}</h2><div class="muted">${esc(item.collection||'Telegram collectible gift')} · ${isListing?'Community listing':'Sample catalog item'}</div><div class="modalPrice">${item.price} TON</div><p class="muted">This is a development preview. The listing is not a live Telegram gift and no payment or transfer will occur.</p>${isListing?'<button class="wide" id="demoBuy">Create demo order</button>':'<button class="wide" id="listGift">Create a demo listing</button>'}`;
d.showModal();$('demoBuy')?.addEventListener('click',async()=>{try{await api('/api/orders',{method:'POST',body:JSON.stringify({listingId:item.id})});d.close();toast('Demo order created — no payment made')}catch(e){toast(e.message)}});
$('listGift')?.addEventListener('click',()=>{d.close();showListing(item)})}
function showListing(item){$('modalBody').innerHTML=`<h2 class="modalTitle">List ${esc(item.name)}</h2><p class="muted">Create a local demo listing. This does not deposit or transfer a Telegram gift.</p><input class="field" id="listingPrice" type="number" min="0.01" step="0.01" value="${item.price}" placeholder="Price in TON"><button class="wide" id="createListing">Publish demo listing</button>`;$('modal').showModal();$('createListing').onclick=async()=>{try{const d=await api('/api/listings',{method:'POST',body:JSON.stringify({giftId:item.id,price:$('listingPrice').value})});listings.unshift(d);$('modal').close();tab='listed';document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x.dataset.tab===tab));render();toast('Demo listing published')}catch(e){toast(e.message)}}}
document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x===b));render()});
document.querySelectorAll('.chip').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;document.querySelectorAll('.chip').forEach(x=>x.classList.toggle('active',x===b));render()});
$('search').oninput=render;$('sort').onchange=render;$('profileBtn').onclick=()=>{tab='profile';document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x.dataset.tab===tab));render()};
$('modal').addEventListener('click',e=>{if(e.target===$('modal'))$('modal').close()});
init();