// ARQr — visualizador de maquetes em realidade aumentada
// Modo RA: rastreia o selo ARQr impresso (MindAR) e apoia o edifício sobre ele.
// Modo 3D: visualização orbital comum, sem câmera (computador ou celular).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const id = (params.get('p') || 'demo').replace(/[^a-zA-Z0-9_-]/g, '');
const modo = params.get('modo') === '3d' ? '3d' : 'ra';

const TAMANHO_PADRAO = 2.5;    // maior dimensão em planta = 2,5 larguras do selo
const COR_CORTE = 0x2f2f2f;    // cor do "poché" nas faces cortadas

// ---------- interface ----------
function irPara(novoModo) {
  const u = new URL(location.href);
  u.searchParams.set('modo', novoModo);
  location.href = u.toString();
}
$('#btnRA').classList.toggle('ativo', modo === 'ra');
$('#btn3D').classList.toggle('ativo', modo === '3d');
$('#btnRA').onclick = () => modo !== 'ra' && irPara('ra');
$('#btn3D').onclick = () => modo !== '3d' && irPara('3d');
$('#btnCortes').onclick = () => {
  const p = $('#painelCortes');
  p.hidden = !p.hidden;
  $('#btnCortes').classList.toggle('ativo', !p.hidden);
};
function mensagem(txt) { $('#msgCarregando').textContent = txt; }
function falha(txt) {
  $('#carregando').classList.remove('oculto');
  document.querySelector('.spinner').style.display = 'none';
  mensagem(txt);
}

// ---------- carregar dados do projeto ----------
let meta = { nome: id, arquivo: id + '.glb' };
try {
  const r = await fetch(`models/${id}.json`, { cache: 'no-cache' });
  if (r.ok) Object.assign(meta, await r.json());
} catch { /* sem metadados: usa o padrão */ }
$('#nome').textContent = meta.nome;
document.title = `${meta.nome} · ARQr`;

const loader = new GLTFLoader();
const draco = new DRACOLoader();
draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/');
loader.setDRACOLoader(draco);

let gltf;
try {
  gltf = await loader.loadAsync(`models/${meta.arquivo}?v=${encodeURIComponent(meta.versao || '')}`, (e) => {
    if (e.total) mensagem(`Carregando maquete… ${Math.round((e.loaded / e.total) * 100)}%`);
  });
} catch (err) {
  falha(`Não encontrei a maquete "${id}". Confira o QR code ou publique o modelo de novo pelo ARQr no Revit.`);
  throw err;
}

// ---------- preparar o modelo ----------
// Hierarquia: ctrl (gestos do usuário) → modelo (centrado, base em y=0, escalado)
const modelo = new THREE.Group();
const ctrl = new THREE.Group();
ctrl.add(modelo);

const raiz = gltf.scene;
const caixa = new THREE.Box3().setFromObject(raiz);
const centro = caixa.getCenter(new THREE.Vector3());
raiz.position.set(-centro.x, -caixa.min.y, -centro.z);
modelo.add(raiz);
const tam = caixa.getSize(new THREE.Vector3());
const escala = (meta.escala || TAMANHO_PADRAO) / Math.max(tam.x, tam.z, 1e-6);
modelo.scale.setScalar(escala);
// limites locais do modelo (já centrado)
const lim = {
  min: new THREE.Vector3(-tam.x / 2, 0, -tam.z / 2),
  max: new THREE.Vector3(tam.x / 2, tam.y, tam.z / 2),
};

// planos de corte compartilhados por todos os materiais
const planosAtivos = [];
const materiais = new Set();
const matCorte = new THREE.MeshBasicMaterial({ color: COR_CORTE, side: THREE.BackSide, clippingPlanes: planosAtivos });
materiais.add(matCorte);
const malhas = [];
raiz.traverse((o) => { if (o.isMesh) malhas.push(o); });
for (const m of malhas) {
  const mats = Array.isArray(m.material) ? m.material : [m.material];
  let opaco = false;
  for (const mat of mats) {
    mat.clippingPlanes = planosAtivos;
    if (!mat.transparent) { mat.side = THREE.FrontSide; opaco = true; }
    materiais.add(mat);
  }
  // "tampa" do corte: faces internas pintadas em cor sólida aparecem só onde o sólido foi cortado
  if (opaco) {
    const tampa = new THREE.Mesh(m.geometry, matCorte);
    tampa.renderOrder = -1;
    m.add(tampa);
  }
}

const cortes = {
  x: { plano: new THREE.Plane(), on: false, t: 0.5, inv: false, n: new THREE.Vector3(-1, 0, 0) },
  y: { plano: new THREE.Plane(), on: false, t: 1.0, inv: false, n: new THREE.Vector3(0, -1, 0) },
  z: { plano: new THREE.Plane(), on: false, t: 0.5, inv: false, n: new THREE.Vector3(0, 0, -1) },
};
function reorganizarPlanos() {
  planosAtivos.length = 0;
  for (const c of Object.values(cortes)) if (c.on) planosAtivos.push(c.plano);
  for (const mat of materiais) mat.needsUpdate = true;
}
const _n = new THREE.Vector3(), _p = new THREE.Vector3();
function atualizarPlanos() {
  modelo.updateWorldMatrix(true, false);
  for (const [eixo, c] of Object.entries(cortes)) {
    if (!c.on) continue;
    _n.copy(c.n).multiplyScalar(c.inv ? -1 : 1);
    _p.set(0, 0, 0);
    _p[eixo] = lim.min[eixo] + (lim.max[eixo] - lim.min[eixo]) * c.t;
    c.plano.setFromNormalAndCoplanarPoint(_n, _p).applyMatrix4(modelo.matrixWorld);
  }
}
document.querySelectorAll('.corte').forEach((el) => {
  const c = cortes[el.dataset.eixo];
  const chk = el.querySelector('input[type=checkbox]');
  const sl = el.querySelector('input[type=range]');
  sl.value = c.t * 1000;
  chk.onchange = () => { c.on = chk.checked; el.classList.toggle('on', c.on); reorganizarPlanos(); };
  sl.oninput = () => {
    c.t = sl.value / 1000;
    if (!c.on) { chk.checked = true; chk.onchange(); }
  };
  el.querySelector('.inverter').onclick = () => { c.inv = !c.inv; };
});

function resetar() {
  ctrl.position.set(0, 0, 0);
  ctrl.rotation.set(0, 0, 0);
  ctrl.scale.setScalar(1);
  document.querySelectorAll('.corte').forEach((el) => {
    const c = cortes[el.dataset.eixo];
    c.on = false; c.inv = false; c.t = el.dataset.eixo === 'y' ? 1 : 0.5;
    el.classList.remove('on');
    el.querySelector('input[type=checkbox]').checked = false;
    el.querySelector('input[type=range]').value = c.t * 1000;
  });
  reorganizarPlanos();
}

// as luzes ficam presas ao "chão" da maquete, para a iluminação acompanhar o selo
function luzes(pai) {
  pai.add(new THREE.HemisphereLight(0xffffff, 0x666666, 2.2));
  const sol = new THREE.DirectionalLight(0xffffff, 1.8);
  sol.position.set(1, 3, 2);
  const alvo = new THREE.Object3D();
  pai.add(sol, alvo);
  sol.target = alvo;
}

// ---------- gestos (modo RA) ----------
function ativarGestos() {
  const area = $('#gestos');
  const toques = new Map();
  let anterior = null;
  const leitura = () => {
    const p = [...toques.values()];
    if (p.length === 1) return { n: 1, x: p[0].x, y: p[0].y };
    const [a, b] = p;
    return { n: 2, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
      d: Math.hypot(b.x - a.x, b.y - a.y), ang: Math.atan2(b.y - a.y, b.x - a.x) };
  };
  const passoPan = () => 2.5 / Math.min(innerWidth, innerHeight);
  area.addEventListener('pointerdown', (e) => {
    area.setPointerCapture(e.pointerId);
    toques.set(e.pointerId, { x: e.clientX, y: e.clientY, botao: e.button, shift: e.shiftKey });
    anterior = toques.size <= 2 ? leitura() : null;
  });
  area.addEventListener('pointermove', (e) => {
    if (!toques.has(e.pointerId)) return;
    const t = toques.get(e.pointerId);
    t.x = e.clientX; t.y = e.clientY;
    if (toques.size > 2 || !anterior) return;
    const agora = leitura();
    if (agora.n === 1 && anterior.n === 1) {
      const dx = agora.x - anterior.x, dy = agora.y - anterior.y;
      if (t.botao === 2 || t.shift) {           // mouse: botão direito ou Shift = mover
        ctrl.position.x += dx * passoPan();
        ctrl.position.z += dy * passoPan();
      } else {
        ctrl.rotation.y += dx * 0.012;          // um dedo = girar
      }
    } else if (agora.n === 2 && anterior.n === 2) {
      const s = THREE.MathUtils.clamp(ctrl.scale.x * (agora.d / anterior.d), 0.1, 25);
      ctrl.scale.setScalar(s);                  // pinça = zoom
      let da = agora.ang - anterior.ang;
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      ctrl.rotation.y -= da;                    // girar dois dedos = rotação
      ctrl.position.x += (agora.x - anterior.x) * passoPan();   // arrastar dois dedos = mover
      ctrl.position.z += (agora.y - anterior.y) * passoPan();
    }
    anterior = agora;
  });
  const soltar = (e) => { toques.delete(e.pointerId); anterior = toques.size ? leitura() : null; };
  area.addEventListener('pointerup', soltar);
  area.addEventListener('pointercancel', soltar);
  area.addEventListener('contextmenu', (e) => e.preventDefault());
  area.addEventListener('wheel', (e) => {
    e.preventDefault();
    ctrl.scale.setScalar(THREE.MathUtils.clamp(ctrl.scale.x * Math.exp(-e.deltaY * 0.0015), 0.1, 25));
  }, { passive: false });
}

// ---------- modo RA ----------
async function iniciarRA() {
  const { MindARThree } = await import('mindar-image-three');
  const mindar = new MindARThree({
    container: $('#stage'),
    imageTargetSrc: 'targets/arqr.mind',
    uiLoading: 'no', uiScanning: 'no', uiError: 'no',
    filterMinCF: 0.0001, filterBeta: 10,
  });
  const { renderer, scene, camera } = mindar;
  renderer.localClippingEnabled = true;
  const ancora = mindar.addAnchor(0);
  const base = new THREE.Group();
  base.rotation.x = Math.PI / 2;     // o "chão" do modelo passa a ser o papel
  base.add(ctrl);
  luzes(base);
  ancora.group.add(base);

  let visto = false, fixar = true;
  ancora.onTargetFound = () => { visto = true; $('#dica').classList.add('oculta'); };
  ancora.onTargetLost = () => { if (!fixar) $('#dica').classList.remove('oculta'); };
  $('#btnFixar').onclick = () => {
    fixar = !fixar;
    $('#btnFixar').classList.toggle('ativo', fixar);
  };
  $('#btnReset').onclick = resetar;
  ativarGestos();

  mensagem('Abrindo a câmera…');
  await mindar.start();
  $('#carregando').classList.add('oculto');
  renderer.setAnimationLoop(() => {
    if (fixar && visto) ancora.group.visible = true;
    atualizarPlanos();
    renderer.render(scene, camera);
  });
}

// ---------- modo 3D ----------
function iniciar3D() {
  $('#gestos').style.display = 'none';
  $('#dica').style.display = 'none';
  $('#btnFixar').style.display = 'none';

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.localClippingEnabled = true;
  $('#stage').appendChild(renderer.domElement);

  const cena = new THREE.Scene();
  cena.background = new THREE.Color(0x1d2026);
  luzes(cena);
  cena.add(ctrl);
  const chao = new THREE.Mesh(new THREE.CircleGeometry(TAMANHO_PADRAO * 1.2, 64),
    new THREE.MeshBasicMaterial({ color: 0x2a2e36 }));
  chao.rotation.x = -Math.PI / 2;
  chao.position.y = -0.002;
  cena.add(chao);

  const altura = tam.y * escala;
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.01, 200);
  camera.position.set(TAMANHO_PADRAO * 1.3, altura * 0.8 + TAMANHO_PADRAO * 0.7, TAMANHO_PADRAO * 1.6);
  const controles = new OrbitControls(camera, renderer.domElement);
  controles.target.set(0, altura * 0.4, 0);
  controles.enableDamping = true;
  controles.update();
  const posInicial = camera.position.clone();
  $('#btnReset').onclick = () => {
    resetar();
    camera.position.copy(posInicial);
    controles.target.set(0, altura * 0.4, 0);
  };

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
  $('#carregando').classList.add('oculto');
  renderer.setAnimationLoop(() => {
    controles.update();
    atualizarPlanos();
    renderer.render(cena, camera);
  });
  window.__arqr = { renderer, cena, camera, cortes, reorganizarPlanos };
}

if (modo === 'ra') {
  try {
    await iniciarRA();
  } catch (err) {
    console.error(err);
    falha('Não consegui abrir a câmera. Libere o acesso à câmera no navegador ou toque em "3D" para ver a maquete sem realidade aumentada.');
  }
} else {
  iniciar3D();
}
