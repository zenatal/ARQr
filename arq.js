// ARQr — lê o formato compacto .arq (gravado por Maquete.cs, no plugin)
import * as THREE from 'three';

/** Baixa as partes em sequência e descompacta enquanto chegam. */
export async function carregarArq(urls, total, progresso) {
  let recebido = 0;
  const fonte = new ReadableStream({
    async start(c) {
      try {
        for (const u of urls) {
          const r = await fetch(u);
          if (!r.ok) throw new Error(`${u}: ${r.status}`);
          const leitor = r.body.getReader();
          for (;;) {
            const { done, value } = await leitor.read();
            if (done) break;
            recebido += value.length;
            if (progresso) progresso(recebido, total);
            c.enqueue(value);
          }
        }
        c.close();
      } catch (e) { c.error(e); }
    },
  });
  const leitor = fonte.pipeThrough(new DecompressionStream('gzip')).getReader();
  let dados = null, n = 0, inicio = new Uint8Array(0);
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    if (!dados) {
      const j = new Uint8Array(inicio.length + value.length);
      j.set(inicio); j.set(value, inicio.length); inicio = j;
      if (inicio.length < 12) continue;
      dados = new Uint8Array(new DataView(inicio.buffer).getUint32(8, true));
      dados.set(inicio); n = inicio.length;
    } else { dados.set(value, n); n += value.length; }
  }
  if (!dados || n !== dados.length || String.fromCharCode(...dados.subarray(0, 4)) !== 'ARQ1') throw new Error('arquivo incompleto');
  return montar(dados);
}

function montar(d) {
  const nj = new DataView(d.buffer).getUint32(4, true);
  const cab = JSON.parse(new TextDecoder().decode(d.subarray(12, 12 + nj)));
  let p = 12 + nj;
  const mats = cab.materiais.map((m) => new THREE.MeshStandardMaterial({
    name: m.n, color: new THREE.Color().setRGB(m.c[0], m.c[1], m.c[2]), metalness: 0, roughness: 0.85,
    ...(m.a < 0.99 ? { transparent: true, opacity: m.a, depthWrite: false, side: THREE.DoubleSide } : {}),
  }));
  const raiz = new THREE.Group();
  for (const m of cab.malhas) {
    const nv = m.v, ni = m.i;
    const ind = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    for (let i = 0, topo = 0; i < ni; i++) {
      const v = topo - (d[p + i] | (d[p + ni + i] << 8) | (d[p + 2 * ni + i] << 16) | (d[p + 3 * ni + i] << 24));
      if (v === topo) topo++;
      ind[i] = v;
    }
    p += ni * 4;
    const pos = new Int32Array(nv * 3); let maior = 0;
    for (let e = 0; e < 3; e++) {
      const f = p + e * 3 * nv; let a = 0;
      for (let i = 0; i < nv; i++) {
        const z = d[f + i] | (d[f + nv + i] << 8) | (d[f + 2 * nv + i] << 16);
        a += (z >>> 1) ^ -(z & 1);
        pos[i * 3 + e] = a; if (a > maior) maior = a;
      }
    }
    p += nv * 9;
    const nor = new Int8Array(nv * 3);
    for (let e = 0; e < 3; e++) { let a = 0; const f = p + e * nv; for (let i = 0; i < nv; i++) { a = (a + d[f + i]) << 24 >> 24; nor[i * 3 + e] = a; } }
    p += nv * 3;
    const g = new THREE.BufferGeometry();
    g.setIndex(new THREE.BufferAttribute(ind, 1));
    g.setAttribute('position', new THREE.BufferAttribute(maior > 65535 ? new Float32Array(pos) : new Uint16Array(pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
    let o;
    if (m.k) {
      const f = new Float32Array(d.slice(p, p + m.k * 48).buffer); p += m.k * 48;
      o = new THREE.InstancedMesh(g, mats[m.m], m.k);
      const M = new THREE.Matrix4(), L = new THREE.Matrix4().makeScale(m.q, m.q, m.q).setPosition(m.o[0], m.o[1], m.o[2]);
      for (let i = 0; i < m.k; i++) { M.set(...f.subarray(i * 12, i * 12 + 12), 0, 0, 0, 1); o.setMatrixAt(i, M.multiply(L)); }
    } else {
      o = new THREE.Mesh(g, mats[m.m]);
      o.scale.setScalar(m.q); o.position.set(m.o[0], m.o[1], m.o[2]);
    }
    raiz.add(o);
  }
  return raiz;
}
