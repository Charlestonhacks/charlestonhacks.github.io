/** Rosa's local 64×32 mural: original pixel-art compositions, migration and drawing helpers. */
export const MURAL_WIDTH = 64;
export const MURAL_HEIGHT = 32;
export const MURAL_SIZE = MURAL_WIDTH * MURAL_HEIGHT;
export const LEGACY_SEED = Object.freeze(['.....oo....*..........*...........*.........', '....oo..............#.#.#.....*.............', '....oo.....*.......#.#|#.#.......*..........', '.....oo.......*.....##|##...................', '..................#..||..#....pppp..........', '...*.................||......pppp.yyyy......', '.....................||......p.pp.yyyy.bbbb.', '.....................||....*.pppp.y.yy.bbbb.', '~~~~.~~~~~...........||......p.pp.yyyy.b.bb.', '~~~~~~~~~~~~~~~~~~~~~||~~~~~~pppp.y.yy.bbbb.', '~~~~~~~~~~~~~~~~~~~~~~~~~~~~~pppp.yyyy.bbbb.', '~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~']);
export const MURAL_PALETTE = Object.freeze({
  '.': { name: 'Night sky', hex: '#26304d', css: 'm-sky' },
  o: { name: 'White', hex: '#f4f1e8', css: 'm-moon' },
  '*': { name: 'Gold', hex: '#ffd166', css: 'm-star' },
  '~': { name: 'Teal', hex: '#4fe0c8', css: 'm-teal' },
  '#': { name: 'Leaf', hex: '#3a8d4a', css: 'm-leaf' },
  '|': { name: 'Brown', hex: '#8a5a33', css: 'm-trunk' },
  p: { name: 'Pink', hex: '#ff9ed2', css: 'm-pink' },
  y: { name: 'Yellow', hex: '#ffe09a', css: 'm-yellow' },
  b: { name: 'Blue', hex: '#6fd3ff', css: 'm-blue' },
  g: { name: 'Green', hex: '#8ef0b5', css: 'm-green' },
  r: { name: 'Red', hex: '#ff8a65', css: 'm-red' },
  v: { name: 'Violet', hex: '#b39dff', css: 'm-violet' },
  N: { name: 'Midnight', hex: '#11192d', css: 'm-midnight' },
  I: { name: 'Indigo', hex: '#36476a', css: 'm-indigo' },
  M: { name: 'Mulberry', hex: '#66436b', css: 'm-mulberry' },
  S: { name: 'Sunset', hex: '#a7557d', css: 'm-sunset' },
  C: { name: 'Coral', hex: '#eb8b83', css: 'm-coral' },
  A: { name: 'Amber', hex: '#ffb45b', css: 'm-amber' },
  W: { name: 'Deep water', hex: '#1b5267', css: 'm-water' },
  T: { name: 'Sea glass', hex: '#36888e', css: 'm-seaglass' },
  D: { name: 'Dark pine', hex: '#163d40', css: 'm-pine' },
  L: { name: 'Lavender haze', hex: '#8f78ab', css: 'm-lavender' },
  P: { name: 'Soft peach', hex: '#f6c3a3', css: 'm-peach' },
  Q: { name: 'Electric cyan', hex: '#31e7ff', css: 'm-cyan' },
  H: { name: 'Hot magenta', hex: '#ed5fa8', css: 'm-magenta' },
});
const NAMES = Object.freeze({ sky: '.', 'night sky': '.', white: 'o', gold: '*', teal: '~', leaf: '#', brown: '|', pink: 'p', yellow: 'y', blue: 'b', green: 'g', red: 'r', orange: 'r', violet: 'v', purple: 'v', midnight: 'N', indigo: 'I', mulberry: 'M', sunset: 'S', coral: 'C', amber: 'A', water: 'W', 'deep water': 'W', seaglass: 'T', 'sea glass': 'T', pine: 'D', 'dark pine': 'D', lavender: 'L', 'lavender haze': 'L', peach: 'P', 'soft peach': 'P', cyan: 'Q', 'electric cyan': 'Q', magenta: 'H', 'hot magenta': 'H' });
export const ink = name => typeof name === 'string' && Object.hasOwn(NAMES, name) ? NAMES[name] : null;
export const validIndex = i => Number.isInteger(i) && i >= 0 && i < MURAL_SIZE;
export const validInk = ch => typeof ch === 'string' && Object.hasOwn(MURAL_PALETTE, ch);
export const validMural = rows => Array.isArray(rows) && rows.length === MURAL_HEIGHT &&
  rows.every(row => typeof row === 'string' && row.length === MURAL_WIDTH && [...row].every(validInk));
export const sameMural = (a, b) => validMural(a) && validMural(b) && a.every((row, i) => row === b[i]);

/** The hand-authored pixel compositions are generated deterministically, never remote images. */
function art(background) {
  const grid = Array.from({length:MURAL_HEIGHT},(_,y)=>Array(MURAL_WIDTH).fill(background(y)));
  const dot=(x,y,ch)=>{if(x>=0&&x<MURAL_WIDTH&&y>=0&&y<MURAL_HEIGHT)grid[y][x]=ch;};
  const rect=(x,y,w,h,ch)=>{for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)dot(i,j,ch);};
  const line=(x,y,xx,yy,ch)=>{const dx=Math.abs(xx-x),dy=-Math.abs(yy-y),sx=x<xx?1:-1,sy=y<yy?1:-1;let e=dx+dy;while(true){dot(x,y,ch);if(x===xx&&y===yy)break;const t=e*2;if(t>=dy){e+=dy;x+=sx;}if(t<=dx){e+=dx;y+=sy;}}};
  const disk=(x,y,r,ch)=>{for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++)if(i*i+j*j<=r*r+.1)dot(x+i,y+j,ch);};
  const finish=()=>Object.freeze(grid.map(row=>row.join('')));
  return {dot,rect,line,disk,finish};
}
const stars=[[3,2],[9,5],[15,2],[22,5],[28,1],[35,3],[42,2],[53,5],[60,2],[57,8],[12,8],[31,7]];
function palms(a,x,y,flip=1){
  a.line(x,y,x+flip,y-8,'D');a.line(x+1,y,x+flip+1,y-8,'D');
  const cx=x+flip,cy=y-8;
  for(const [dx,dy] of [[-5,1],[-4,-1],[-2,-3],[1,-3],[4,-2],[6,0],[4,2],[-3,3]]) {
    a.line(cx,cy,cx+dx,cy+dy,'D'); a.dot(cx+dx,cy+dy+1,'D');
  }
  a.dot(cx,cy,'#');
}
function harbor(){
  const a=art(y=>y<4?'N':y<8?'.':y<12?'I':y<15?'M':y<18?'S':y<21?'C':y<23?'W':y<27?'T':'W');
  for(const [x,y] of stars) a.dot(x,y,y<4?'v':'o');
  a.disk(49,9,5,'P');a.rect(44,9,11,1,'I');a.rect(45,12,9,1,'M');
  // Charleston waterfront roofs and steeple on the horizon.
  for(const [x,w,h,c] of [[0,6,3,'I'],[7,5,4,'.'],[13,6,3,'I'],[20,5,2,'I'],[26,4,3,'.'],[55,4,3,'I'],[60,4,5,'.']]){
    a.rect(x,21-h,w,h,c);a.line(x,21-h,x+Math.floor(w/2),19-h,c);a.line(x+Math.floor(w/2),19-h,x+w-1,21-h,c);
    if(w>3)a.dot(x+2,20,'A');
  }
  a.rect(15,14,2,7,'N');a.line(15,14,16,10,'N');a.dot(16,9,'A');a.dot(15,17,'y');
  // Two recognizable cable-stayed towers and deck of the Ravenel Bridge.
  a.line(24,19,24,21,'N');a.line(53,19,53,21,'N');
  for(const x of [32,45]){
    a.line(x-2,21,x,7,'N');a.line(x+2,21,x,7,'N');a.line(x-1,17,x+1,17,'N');
    a.line(x,8,x-7,18,'P');a.line(x,8,x+7,18,'P');
    a.line(x,11,x-5,18,'P');a.line(x,11,x+5,18,'P');
    a.dot(x,7,'o');
  }
  a.rect(22,18,33,2,'N'); for(let x=23;x<55;x+=3)a.dot(x,18,'A');
  for(let y=22;y<31;y++) {
    const from=24+((y*7)%9), len=6+(y%5)*2;
    a.rect(from,y,len,1,y%2?'T':'I');
    a.rect(45+(y%4),y,Math.max(1,7-(y-22)%6),1,y%3?'S':'A');
    a.rect((y*13)%20,y,3+y%5,1,y%2?'~':'I');
  }
  a.rect(0,31,64,1,'N');a.rect(0,29,9,3,'N');a.rect(55,30,9,2,'N');
  palms(a,5,30,1);palms(a,59,31,-1);
  a.line(0,30,9,30,'D');a.line(55,30,63,30,'D');
  return a.finish();
}
function future(){
  const a=art(y=>y<6?'N':y<12?'.':y<17?'M':y<23?'I':'N');
  for(const [x,y] of stars)a.dot(x,y,'Q');
  a.disk(48,9,6,'H');for(let y=10;y<15;y+=2)a.rect(42,y,13,1,'.');
  for(const [x,w,h,c] of [[0,7,11,'I'],[8,6,15,'.'],[15,8,9,'N'],[25,7,19,'N'],[34,7,12,'.'],[43,6,10,'I'],[52,6,16,'N'],[59,5,9,'.']]){
    a.rect(x,23-h,w,h,c);a.rect(x+1,23-h-1,w-2,1,'L');
    for(let y=25-h;y<23;y+=3)for(let i=x+1;i<x+w-1;i+=2)a.dot(i,y,(i+y)%4?'Q':'H');
  }
  a.line(28,3,28,0,'Q');a.rect(0,23,64,1,'H');a.rect(0,24,64,1,'I');
  for(let x=0;x<64;x+=8)a.line(31,24,x,31,'I');
  for(const y of [26,29])a.rect(0,y,64,1,'M');
  a.line(12,17,20,17,'Q');a.line(18,17,23,12,'Q');a.dot(23,12,'o');
  return a.finish();
}
function garden(){
  const a=art(y=>y<6?'N':y<13?'.':y<19?'I':y<25?'D':'N');
  for(const [x,y] of stars)a.dot(x,y,'y');
  a.disk(32,9,5,'P');a.disk(34,8,5,'.');
  for(const [x,h,c] of [[5,9,'p'],[13,13,'v'],[22,6,'y'],[30,12,'Q'],[39,8,'A'],[48,13,'H'],[57,7,'g']]){
    const y=29-h;a.line(x,31,x,y,'#');a.line(x,28,x-3,25,'g');a.line(x,26,x+3,23,'#');
    a.disk(x,y,2,c);a.dot(x,y,'o');a.dot(x+3,y-2,'*');a.dot(x-3,y+2,'L');
  }
  for(let x=0;x<64;x+=3)a.dot(x,31,x%2?'#':'D');
  return a.finish();
}
export const MURAL_TEMPLATES = Object.freeze({
  harbor: {name:'Lowcountry After Dark',rows:harbor()},
  future: {name:'Charleston of Tomorrow',rows:future()},
  garden: {name:'Garden of Ideas',rows:garden()},
});
export const MURAL_SEED = MURAL_TEMPLATES.harbor.rows;
export const PALETTE_GROUPS = Object.freeze({
  coastal: ['N','.','I','M','S','C','P','A','o','y','W','T','~','D','#','|','b','r'],
  neon: ['N','.','I','L','v','H','p','Q','b','~','g','A','y','o','r'],
  garden: ['N','.','D','#','g','|','T','~','P','p','H','v','*','y','r','o'],
  all: Object.keys(MURAL_PALETTE),
});
const oldWidth=44,oldHeight=12, offsetX=10,offsetY=10;
export const isLegacyMural=rows=>Array.isArray(rows)&&!rows.some(row=>typeof row==='string'&&row.length===MURAL_WIDTH)&&(rows.length===oldHeight || rows.some(row=>typeof row==='string'&&row.length===oldWidth));
function repairLegacy(rows){
  return LEGACY_SEED.map((seed,y)=>{
    const row=rows[y];
    return typeof row==='string'&&row.length===oldWidth?[...row].map((ch,x)=>Object.hasOwn(MURAL_PALETTE,ch)?ch:seed[x]).join(''):seed;
  });
}
/** Preserve every legacy pixel in a centered, bordered panel; untouched defaults get the new artwork. */
export function normalizeMural(rows) {
  if(isLegacyMural(rows)){
    const prior=repairLegacy(rows);
    if(prior.every((row,i)=>row===LEGACY_SEED[i]))return MURAL_SEED.slice();
    const a=art(y=>y<6?'N':y<24?'.':'N');
    a.rect(offsetX-1,offsetY-1,oldWidth+2,oldHeight+2,'I');
    prior.forEach((row,y)=>[...row].forEach((ch,x)=>a.dot(x+offsetX,y+offsetY,ch)));
    return a.finish().slice();
  }
  return MURAL_SEED.map((seed,y)=>{
    const row=Array.isArray(rows)?rows[y]:null;
    if(typeof row!=='string'||row.length!==MURAL_WIDTH)return seed;
    return [...row].map((ch,x)=>validInk(ch)?ch:seed[x]).join('');
  });
}
export function migrateTouches(rows,touches){
  const source=Array.isArray(touches)?touches:[];
  if(!isLegacyMural(rows))return [...new Set(source.filter(validIndex))];
  const prior=repairLegacy(rows), indices=new Set(source.filter(i=>Number.isInteger(i)&&i>=0&&i<oldWidth*oldHeight));
  for(let y=0;y<oldHeight;y++)for(let x=0;x<oldWidth;x++)if(prior[y][x]!==LEGACY_SEED[y][x])indices.add(y*oldWidth+x);
  return [...indices].map(i=>(Math.floor(i/oldWidth)+offsetY)*MURAL_WIDTH+i%oldWidth+offsetX);
}
export function pixel(rows, i) { return rows[Math.floor(i / MURAL_WIDTH)][i % MURAL_WIDTH]; }
export function setPixel(rows, i, ch) {
  if (!validIndex(i) || !validInk(ch)) return false;
  const y = Math.floor(i / MURAL_WIDTH), x = i % MURAL_WIDTH;
  if (rows[y][x] === ch) return false;
  rows[y] = rows[y].slice(0, x) + ch + rows[y].slice(x + 1);
  return true;
}
export function changedPixels(a, b) {
  const changes = [];
  for (let i = 0; i < MURAL_SIZE; i++) if (pixel(a, i) !== pixel(b, i)) changes.push(i);
  return changes;
}
/** Bresenham line between sampled pointer cells, so a quick drag leaves no holes. */
export function linePixels(from, to) {
  if (!validIndex(from) || !validIndex(to)) return [];
  let x = from % MURAL_WIDTH, y = Math.floor(from / MURAL_WIDTH);
  const tx = to % MURAL_WIDTH, ty = Math.floor(to / MURAL_WIDTH);
  const dx = Math.abs(tx - x), dy = -Math.abs(ty - y), sx = x < tx ? 1 : -1, sy = y < ty ? 1 : -1;
  let err = dx + dy;
  const cells = [];
  while (true) {
    cells.push(y * MURAL_WIDTH + x);
    if (x === tx && y === ty) return cells;
    const e = 2 * err;
    if (e >= dy) { err += dy; x += sx; }
    if (e <= dx) { err += dx; y += sy; }
  }
}

// Stamps use transparent spaces; all output uses the existing validated palette.
export const STAMPS = Object.freeze({
  spark: {name:'Spark',rows:['  *  ','  y  ','*yoy*','  y  ','  *  ']},
  heart: {name:'Heart',rows:[' pp pp ','ppppppp','HHHHHHH',' HHHHH ','  HHH  ','   H   ']},
  palmetto: {name:'Palmetto',rows:['  # #  ',' ##g## ','###g###','  #|#  ','   |   ','   |   ','  |||  ']},
  robot: {name:'Robot',rows:['   Q   ','  III  ',' IQQQI ',' IQIQI ',' IIIII ','  I I  ',' II II ']},
  bridge: {name:'Bridge',rows:['  o   o  ','  Q   Q  ',' QIQ QIQ ','Q I Q I Q','AAAAAAAAA','  I   I  ']},
  flower: {name:'Flower',rows:['  ppp  ',' ppypp ','  ppp  ','   #   ',' g##g  ','   #   ']},
  bulb: {name:'Lightbulb',rows:['  yyy  ',' yoooy ',' yoooy ','  yoy  ','  AAA  ','   o   ']},
  rocket: {name:'Rocket',rows:['   o   ','  ooo  ','  oQo  ','  oQo  ','rooooor','   A   ','  AyA  ']},
});
export function brushCells(index,size=1){
  if(!validIndex(index))return [];
  const x=index%MURAL_WIDTH,y=Math.floor(index/MURAL_WIDTH),r=size===3?1:0,out=[];
  for(let j=y-r;j<=y+r;j++)for(let i=x-r;i<=x+r;i++)if(i>=0&&i<MURAL_WIDTH&&j>=0&&j<MURAL_HEIGHT)out.push(j*MURAL_WIDTH+i);
  return out;
}
export function stampChanges(index,id){
  if(!validIndex(index)||!Object.hasOwn(STAMPS,id))return [];
  const rows=STAMPS[id].rows,w=Math.max(...rows.map(r=>r.length)),x=index%MURAL_WIDTH-Math.floor(w/2),y=Math.floor(index/MURAL_WIDTH)-Math.floor(rows.length/2),out=[];
  rows.forEach((row,j)=>[...row].forEach((ch,i)=>{
    if(validInk(ch)&&x+i>=0&&x+i<MURAL_WIDTH&&y+j>=0&&y+j<MURAL_HEIGHT)out.push([(y+j)*MURAL_WIDTH+x+i,ch]);
  }));
  return out;
}
export function fillCells(rows,index){
  if(!validIndex(index)||!validMural(rows))return [];
  const color=pixel(rows,index),seen=new Set([index]),queue=[index];
  for(let i=0;i<queue.length;i++){
    const n=queue[i],x=n%MURAL_WIDTH;
    for(const next of [x>0?n-1:-1,x<MURAL_WIDTH-1?n+1:-1,n-MURAL_WIDTH,n+MURAL_WIDTH])
      if(validIndex(next)&&!seen.has(next)&&pixel(rows,next)===color){seen.add(next);queue.push(next);}
  }
  return queue;
}
