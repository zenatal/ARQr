// ARQr — visualizador de maquetes em 3D e realidade aumentada · © 2026 ZEN softwares
// Abre sempre no modo 3D; a RA só liga quando a pessoa toca no botão "RA".
// Modo RA: o 8th Wall Engine (com SLAM) encontra o selo ARQr impresso, ancora a maquete
//          no ambiente e a mantém travada no lugar, mesmo sem ver mais o selo.
// Modo RA simples (reserva): MindAR, a maquete acompanha o selo enquanto ele estiver visível.
// Modo 3D: visualização orbital comum, sem câmera (computador ou celular).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { carregarArq } from './arq.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const id = (params.get('p') || 'demo').replace(/[^a-zA-Z0-9_-]/g, '');
const modo = ['ra', 'ra-simples'].includes(params.get('modo')) ? params.get('modo') : '3d';
const folha = (params.get('f') || '').replace(/[^a-zA-Z0-9_.-]/g, '');

const TAMANHO_PADRAO = 2.5;    // maior dimensão em planta = 2,5 larguras do selo
const COR_CORTE = 0x2f2f2f;    // cor do "poché" nas faces cortadas

// ---------- interface ----------
function irPara(novoModo) {
  const u = new URL(location.href);
  u.searchParams.set('modo', novoModo);
  location.href = u.toString();
}
$('#btnRA').classList.toggle('ativo', modo !== '3d');
$('#btn3D').classList.toggle('ativo', modo === '3d');
$('#btnRA').onclick = () => modo === '3d' && irPara('ra');
$('#btn3D').onclick = () => modo !== '3d' && irPara('3d');
$('#btnCortes').onclick = () => {
  const p = $('#painelCortes');
  p.hidden = !p.hidden;
  $('#btnCortes').classList.toggle('ativo', !p.hidden);
};
function mensagem(txt) { $('#msgCarregando').textContent = txt; }
function situacao(txt) { const el = $('#dica'); el.textContent = txt; el.classList.toggle('oculta', !txt); }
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

let raiz;
try {
  const v = encodeURIComponent(meta.versao || '');
  if (meta.partes) {
    // formato compacto (versão 0.3 em diante)
    const mb = (n) => (n / 1048576).toFixed(1).replace('.', ',');
    raiz = await carregarArq(meta.partes.map((p) => `models/${p}?v=${v}`), meta.bytes, (n, total) =>
      mensagem(n < total ? `Carregando maquete… ${mb(n)} de ${mb(total)} MB` : 'Montando a maquete…'));
  } else {
    // maquetes publicadas por versões anteriores (.glb)
    const loader = new GLTFLoader();
    const draco = new DRACOLoader();
    draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/');
    loader.setDRACOLoader(draco);
    raiz = (await loader.loadAsync(`models/${meta.arquivo}?v=${v}`, (e) => {
      if (e.total) mensagem(`Carregando maquete… ${Math.round((e.loaded / e.total) * 100)}%`);
    })).scene;
  }
} catch (err) {
  falha(`Não encontrei a maquete "${id}". Confira o QR code ou publique o modelo de novo pelo ARQr no Revit.`);
  throw err;
}

// ---------- preparar o modelo ----------
// Hierarquia: ctrl (gestos do usuário) → modelo (centrado, base em y=0, escalado)
const modelo = new THREE.Group();
const ctrl = new THREE.Group();
ctrl.add(modelo);

raiz.updateMatrixWorld(true);
const caixa = new THREE.Box3().setFromObject(raiz);
const centro = caixa.getCenter(new THREE.Vector3());
raiz.position.set(-centro.x, -caixa.min.y, -centro.z);
modelo.add(raiz);
const tam = caixa.getSize(new THREE.Vector3());
// posição e tamanho na prancha (calculados pelo plugin a partir de onde o selo está na folha)
const naFolha = (modo !== '3d' && folha && meta.folhas && meta.folhas[folha]) || null;
const tamanhoAlvo = modo === '3d' ? TAMANHO_PADRAO : (naFolha && naFolha.escala) || meta.escala || TAMANHO_PADRAO;
const escala = tamanhoAlvo / Math.max(tam.x, tam.z, 1e-6);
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
const malhas = [], tampas = [];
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
    const tampa = m.isInstancedMesh ? new THREE.InstancedMesh(m.geometry, matCorte, m.count) : new THREE.Mesh(m.geometry, matCorte);
    if (m.isInstancedMesh) tampa.instanceMatrix = m.instanceMatrix;
    tampa.renderOrder = -1;
    tampa.visible = false;      // só desenha a tampa com algum corte ligado: metade do trabalho para o celular
    tampas.push(tampa);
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
  for (const t of tampas) t.visible = planosAtivos.length > 0;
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

window.__arqr = { cortes, reorganizarPlanos, ctrl };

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

// ---------- âncora (comum aos dois modos de RA) ----------
// Unidade dentro da âncora = largura do marcador.
// Nos dois motores o papel é o plano XY (X para a direita, Y para o alto da folha) e Z sai do papel.
// ancora → naPrancha (desloca do selo até o centro da folha) → base (deita o "chão" no papel) → ctrl → modelo
function montarAncora() {
  const ancora = new THREE.Group();
  const naPrancha = new THREE.Group();
  const dx = (naFolha && naFolha.dx) || 0, dy = (naFolha && naFolha.dy) || 0;
  naPrancha.position.set(dx, dy, 0);
  const base = new THREE.Group();
  base.rotation.x = Math.PI / 2;
  base.add(ctrl);
  luzes(base);
  naPrancha.add(base);
  ancora.add(naPrancha);
  return ancora;
}

// Celulares com várias lentes (ex.: Samsung Ultra) às vezes abrem a câmera no navegador sem foco
// automático contínuo: liga o foco contínuo (e exposição/balanço automáticos) quando o aparelho permite.
async function melhorarCamera(stream) {
  try {
    const trilha = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
    if (!trilha || !trilha.getCapabilities) return;
    const cap = trilha.getCapabilities();
    const avancado = {};
    if (cap.focusMode && cap.focusMode.includes('continuous')) avancado.focusMode = 'continuous';
    if (cap.exposureMode && cap.exposureMode.includes('continuous')) avancado.exposureMode = 'continuous';
    if (cap.whiteBalanceMode && cap.whiteBalanceMode.includes('continuous')) avancado.whiteBalanceMode = 'continuous';
    if (Object.keys(avancado).length) await trilha.applyConstraints({ advanced: [avancado] });
  } catch (e) { console.warn('Não foi possível ajustar o foco da câmera', e); }
}

function carregarScript(src, attrs = {}) {
  return new Promise((ok, erro) => {
    const s = document.createElement('script');
    s.src = src; s.async = true; s.crossOrigin = 'anonymous';
    for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
    s.onload = ok; s.onerror = () => erro(new Error('Falha ao carregar ' + src));
    document.head.appendChild(s);
  });
}

// ---------- modo RA (8th Wall: selo + SLAM, maquete travada no ambiente) ----------
async function iniciar8W() {
  window.THREE = THREE;   // o módulo three.js do 8th Wall usa o THREE global
  mensagem('Carregando realidade aumentada…');
  await carregarScript('https://cdn.jsdelivr.net/npm/@8thwall/engine-binary@1/dist/xr.js', { 'data-preload-chunks': 'slam' });
  const XR8 = window.XR8 || await new Promise((ok) => window.addEventListener('xrloaded', () => ok(window.XR8), { once: true }));
  const alvo = await fetch('image-targets/arqr.json').then((r) => r.json());

  const ancora = montarAncora();
  ancora.visible = false;
  window.__arqr.ancora = ancora;
  let travado = false, leituras = 0, encontrado = false;
  const _p = new THREE.Vector3(), _q = new THREE.Quaternion();

  function atualizarBotao() {
    $('#btnFixar').textContent = travado ? '🔒 Travado' : '📌 Travar';
    $('#btnFixar').classList.toggle('ativo', travado);
  }
  function travar(sim) {
    travado = sim;
    atualizarBotao();
    if (travado) situacao('');
    else situacao(encontrado ? 'Seguindo o selo…' : 'Aponte a câmera para o selo ARQr impresso');
    if (travado) {
      const el = $('#aviso');
      el.textContent = 'Maquete travada: pode andar em volta dela';
      el.classList.add('mostrar');
      setTimeout(() => el.classList.remove('mostrar'), 2500);
    }
  }
  $('#btnFixar').onclick = () => travar(!travado);
  $('#btnReset').onclick = () => { resetar(); travar(false); leituras = 0; };
  atualizarBotao();

  const aoVerSelo = ({ detail }) => {
    if (detail.name !== alvo.name || travado) return;
    encontrado = true;
    const larguraSelo = detail.scale * (detail.scaledWidth || alvo.properties.width / alvo.properties.height);
    _p.set(detail.position.x, detail.position.y, detail.position.z);
    _q.set(detail.rotation.x, detail.rotation.y, detail.rotation.z, detail.rotation.w);
    if (!ancora.visible) {
      ancora.position.copy(_p); ancora.quaternion.copy(_q); ancora.scale.setScalar(larguraSelo);
      ancora.visible = true;
      situacao('Selo encontrado. Segure firme um instante…');
    } else {
      // suaviza a tremedeira enquanto segue o selo
      ancora.position.lerp(_p, 0.35);
      ancora.quaternion.slerp(_q, 0.35);
      ancora.scale.setScalar(THREE.MathUtils.lerp(ancora.scale.x, larguraSelo, 0.35));
    }
    if (++leituras === 40) travar(true);   // ~1 s estável: trava sozinho
  };

  // iPhone: sensores de movimento (necessários para travar a maquete) só liberam após um toque
  $('#carregando').classList.add('oculto');
  await new Promise((ok) => {
    const b = $('#iniciar');
    b.hidden = false;
    b.onclick = async () => {
      b.hidden = true;
      for (const Ev of [window.DeviceMotionEvent, window.DeviceOrientationEvent]) {
        try { if (Ev && typeof Ev.requestPermission === 'function') await Ev.requestPermission(); } catch { }
      }
      ok();
    };
  });
  $('#carregando').classList.remove('oculto');
  mensagem('Abrindo a câmera…');

  const canvas = document.createElement('canvas');
  canvas.id = 'camerafeed';
  $('#stage').appendChild(canvas);
  const ajustarTela = () => {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
  };
  ajustarTela();
  addEventListener('resize', ajustarTela);

  await new Promise((ok, erro) => {
    XR8.XrController.configure({ imageTargetData: [alvo], disableWorldTracking: false, scale: 'responsive' });
    XR8.addCameraPipelineModules([
      XR8.GlTextureRenderer.pipelineModule(),
      XR8.Threejs.pipelineModule(),
      XR8.XrController.pipelineModule(),
      {
        name: 'arqr',
        onStart: () => {
          const { scene, camera, renderer } = XR8.Threejs.xrScene();
          renderer.localClippingEnabled = true;
          scene.add(ancora);
          camera.position.set(0, 1.5, 0);
          XR8.XrController.updateCameraProjectionMatrix({ origin: camera.position, facing: camera.quaternion });
          $('#carregando').classList.add('oculto');
          situacao('Aponte a câmera para o selo ARQr impresso');
          ok();
        },
        onUpdate: () => atualizarPlanos(),
        onCameraStatusChange: ({ status, stream }) => {
          if (status === 'requesting') mensagem('Permita o uso da câmera…');
          if (status === 'hasStream') melhorarCamera(stream);
          if (status === 'failed') erro(new Error('câmera'));
        },
        onException: (e) => erro(e),
        listeners: [
          { event: 'reality.imagefound', process: aoVerSelo },
          { event: 'reality.imageupdated', process: aoVerSelo },
          { event: 'reality.imagelost', process: () => { if (!travado) situacao('Selo fora de vista: a maquete continua no lugar'); } },
        ],
      },
    ]);
    XR8.run({ canvas, allowedDevices: XR8.XrConfig.device().MOBILE_AND_HEADSETS });
  });
  ativarGestos();
  $('#creditos').hidden = false;
}

// ---------- modo RA simples (MindAR): reserva para computador/webcam ----------
async function iniciarMindAR() {
  const { MindARThree } = await import('mindar-image-three');
  // o MindAR abre a câmera sem pedir resolução (o celular entrega 640×480): pede HD e foco contínuo
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    if (c && c.video && typeof c.video === 'object' && !c.video.width)
      c = { ...c, video: { ...c.video, width: { ideal: 1280 }, height: { ideal: 720 } } };
    const stream = await gum(c);
    await melhorarCamera(stream);
    return stream;
  };
  const mindar = new MindARThree({
    container: $('#stage'),
    imageTargetSrc: 'targets/arqr.mind',
    uiLoading: 'no', uiScanning: 'no', uiError: 'no',
    filterMinCF: 0.0001, filterBeta: 10,
  });
  const { renderer, scene, camera } = mindar;
  renderer.localClippingEnabled = true;

  const marcador = mindar.addAnchor(0);
  const ancora = montarAncora();
  // MindAR mede tudo pela largura do marcador e centraliza no meio dele
  marcador.group.add(ancora);

  let visto = false, fixar = true;
  $('#btnFixar').textContent = '📌 Fixar';
  $('#btnFixar').classList.add('ativo');
  marcador.onTargetFound = () => { visto = true; situacao(''); };
  marcador.onTargetLost = () => { if (!fixar) situacao('Aponte a câmera para o selo ARQr impresso'); };
  $('#btnFixar').onclick = () => { fixar = !fixar; $('#btnFixar').classList.toggle('ativo', fixar); };
  $('#btnReset').onclick = resetar;
  ativarGestos();

  mensagem('Abrindo a câmera…');
  await mindar.start();
  $('#carregando').classList.add('oculto');
  situacao('Aponte a câmera para o selo ARQr impresso');
  renderer.setAnimationLoop(() => {
    if (fixar && visto) marcador.group.visible = true;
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
  const controles = new OrbitControls(camera, renderer.domElement);
  controles.enableDamping = true;
  // enquadra a maquete inteira em qualquer tela (torre alta, celular em pé): afasta a câmera
  // só o necessário para os 8 cantos do modelo caberem
  let mexeu = false;
  controles.addEventListener('start', () => { mexeu = true; });
  function enquadrar() {
    mexeu = false;
    const alvo = new THREE.Vector3(0, altura / 2, 0);
    const dir = new THREE.Vector3(1.3, 0.95, 1.6).normalize();          // do alvo para a câmera
    const lado = new THREE.Vector3(0, 1, 0).cross(dir).normalize(), cima = dir.clone().cross(lado);
    const tv = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.78; // folga para o topo e a barra
    const th = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect * 0.92;
    let dist = 0.5;
    const c = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      c.set((i & 1 ? 0.5 : -0.5) * tam.x * escala, (i & 2 ? 0.5 : -0.5) * altura, (i & 4 ? 0.5 : -0.5) * tam.z * escala);
      dist = Math.max(dist, c.dot(dir) + Math.abs(c.dot(lado)) / th, c.dot(dir) + Math.abs(c.dot(cima)) / tv);
    }
    camera.far = dist * 12; camera.updateProjectionMatrix();
    controles.maxDistance = dist * 5;
    controles.target.copy(alvo);
    camera.position.copy(alvo).addScaledVector(dir, dist);
    controles.update();
  }
  enquadrar();
  $('#btnReset').onclick = () => {
    resetar();
    enquadrar();
  };

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    if (!mexeu) enquadrar();
  });
  // a abertura com a marca fica na tela pelo menos 1,8 s, mesmo se a maquete carregar na hora
  setTimeout(() => $('#carregando').classList.add('oculto'), Math.max(0, 1800 - performance.now()));
  renderer.setAnimationLoop(() => {
    controles.update();
    atualizarPlanos();
    renderer.render(cena, camera);
  });
  Object.assign(window.__arqr, { renderer, cena, camera });
}

const ehCelular = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

if (modo === '3d') {
  iniciar3D();
} else if (modo === 'ra' && ehCelular) {
  try {
    await iniciar8W();
  } catch (err) {
    console.warn('8th Wall indisponível, usando o modo simples:', err);
    irPara('ra-simples');
  }
} else {
  try {
    await iniciarMindAR();
  } catch (err) {
    console.error(err);
    falha('Não consegui abrir a câmera. Libere o acesso à câmera no navegador ou toque em "3D" para ver a maquete sem realidade aumentada.');
  }
}
