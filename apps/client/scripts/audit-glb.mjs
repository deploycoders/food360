#!/usr/bin/env node
/**
 * Food360 — Auditor de modelos glTF 2.0 (.glb) para 3D y Realidad Aumentada móvil
 *
 * Uso:
 *   node apps/client/scripts/audit-glb.mjs <ruta-local-o-url-https.glb>
 *
 * No modifica el archivo original; informa geometría, dimensiones en metros/cm,
 * contacto con el suelo (Y=0), transformaciones, materiales PBR, texturas,
 * extensiones requeridas y advertencias de compatibilidad Android/iOS AR.
 */

import fs from "node:fs";
import path from "node:path";

const target = process.argv[2];
if (!target) {
  console.error("Uso: node apps/client/scripts/audit-glb.mjs <ruta-o-url.glb>");
  process.exit(1);
}

async function loadBuffer(source) {
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} al descargar ${source}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }
  return fs.readFileSync(path.resolve(source));
}

function getEffectiveScale(gltf, nodeIdx, visited = new Set()) {
  if (visited.has(nodeIdx)) return [1, 1, 1];
  visited.add(nodeIdx);
  const node = gltf.nodes?.[nodeIdx];
  if (!node) return [1, 1, 1];
  return Array.isArray(node.scale) ? node.scale : [1, 1, 1];
}

function computeParentScales(gltf) {
  const parentMap = new Map();
  (gltf.nodes ?? []).forEach((node, idx) => {
    for (const child of node.children ?? []) {
      parentMap.set(child, idx);
    }
  });

  return (nodeIdx) => {
    let sx = 1;
    let sy = 1;
    let sz = 1;
    let cur = nodeIdx;
    const seen = new Set();
    while (cur !== undefined && !seen.has(cur)) {
      seen.add(cur);
      const [x, y, z] = getEffectiveScale(gltf, cur);
      sx *= x;
      sy *= y;
      sz *= z;
      cur = parentMap.get(cur);
    }
    return [sx, sy, sz];
  };
}

async function main() {
  const buf = await loadBuffer(target);
  const magic = buf.toString("ascii", 0, 4);
  if (magic !== "glTF") {
    throw new Error(`Archivo inválido: cabecera "${magic}" (se esperaba "glTF").`);
  }

  const version = buf.readUInt32LE(4);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString("utf8", 20, 20 + jsonLen));
  const getWorldScale = computeParentScales(gltf);

  const fileMB = +(buf.length / (1024 * 1024)).toFixed(2);
  const extensionsRequired = gltf.extensionsRequired ?? [];
  const extensionsUsed = gltf.extensionsUsed ?? [];

  let totalVertices = 0;
  let totalTriangles = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let hasNonIdentityNodeScale = false;

  (gltf.nodes ?? []).forEach((node, idx) => {
    if (Array.isArray(node.scale) && node.scale.some((v) => Math.abs(v - 1) > 0.001)) {
      hasNonIdentityNodeScale = true;
    }
    if (node.mesh === undefined) return;
    const [sx, sy, sz] = getWorldScale(idx);
    const mesh = gltf.meshes?.[node.mesh];
    for (const prim of mesh?.primitives ?? []) {
      const posAcc = gltf.accessors?.[prim.attributes?.POSITION];
      const idxAcc = prim.indices !== undefined ? gltf.accessors?.[prim.indices] : null;
      totalVertices += posAcc?.count ?? 0;
      totalTriangles += idxAcc
        ? Math.round(idxAcc.count / 3)
        : Math.round((posAcc?.count ?? 0) / 3);
      if (Array.isArray(posAcc?.min) && Array.isArray(posAcc?.max)) {
        minX = Math.min(minX, posAcc.min[0] * sx);
        minY = Math.min(minY, posAcc.min[1] * sy);
        minZ = Math.min(minZ, posAcc.min[2] * sz);
        maxX = Math.max(maxX, posAcc.max[0] * sx);
        maxY = Math.max(maxY, posAcc.max[1] * sy);
        maxZ = Math.max(maxZ, posAcc.max[2] * sz);
      }
    }
  });

  const widthM = Number.isFinite(maxX - minX) ? maxX - minX : 0;
  const heightM = Number.isFinite(maxY - minY) ? maxY - minY : 0;
  const depthM = Number.isFinite(maxZ - minZ) ? maxZ - minZ : 0;

  const images = (gltf.images ?? []).map((img, i) => {
    const bv = img.bufferView !== undefined ? gltf.bufferViews?.[img.bufferView] : null;
    return {
      index: i,
      name: img.name ?? null,
      mimeType: img.mimeType ?? null,
      kb: bv ? Math.round(bv.byteLength / 1024) : null,
    };
  });

  const warnings = [];
  if (version !== 2) warnings.push(`Versión glTF ${version}: se requiere glTF 2.0.`);
  if (fileMB > 5) warnings.push(`Tamaño alto (${fileMB} MB). Ideal para móvil AR: <= 3-4 MB.`);
  if (totalTriangles > 80_000) {
    warnings.push(
      `Geometría muy densa (${totalTriangles.toLocaleString()} triángulos). Recomendado para Android AR / Scene Viewer: 20,000-60,000 triángulos.`,
    );
  }
  if (extensionsRequired.includes("EXT_texture_webp")) {
    warnings.push(
      `EXT_texture_webp figura en extensionsRequired: algunos visores AR (Scene Viewer / iOS Quick Look) pueden fallar sin texturas JPEG/PNG estándar.`,
    );
  }
  if (hasNonIdentityNodeScale) {
    warnings.push(
      `Escala aplicada en nodo transform (no horneada en vértices). Conviene aplicar flatten/bake para máxima coherencia en visores AR.`,
    );
  }
  if (Number.isFinite(minY) && Math.abs(minY) > 0.005) {
    warnings.push(
      `Base del modelo desplazada de Y=0 (minY=${minY.toFixed(4)} m). Apoyar minY en 0 evita que el plato flote o se hunda en la mesa AR.`,
    );
  }
  if (Number.isFinite(maxY) && maxY <= 0) {
    warnings.push(
      `Ningún vértice está por encima de Y=0 (maxY=${maxY.toFixed(4)} m): Scene Viewer (Filament) puede cerrarse con error near=far=0.`,
    );
  }
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  if (Math.abs(centerX) > 0.02 || Math.abs(centerZ) > 0.02) {
    warnings.push(
      `Origen descentrado en X/Z (centro=${centerX.toFixed(3)}, ${centerZ.toFixed(3)} m). Centrar en X=0, Z=0 mejora rotación y colocación AR.`,
    );
  }

  console.log(
    JSON.stringify(
      {
        source: target,
        gltfVersion: version,
        generator: gltf.asset?.generator ?? null,
        fileMB,
        totalVertices,
        totalTriangles,
        dimensionsMeters: {
          width: +widthM.toFixed(4),
          height: +heightM.toFixed(4),
          depth: +depthM.toFixed(4),
        },
        dimensionsCm: {
          width: +(widthM * 100).toFixed(1),
          height: +(heightM * 100).toFixed(1),
          depth: +(depthM * 100).toFixed(1),
        },
        boundingBoxMeters: {
          min: [+minX.toFixed(4), +minY.toFixed(4), +minZ.toFixed(4)],
          max: [+maxX.toFixed(4), +maxY.toFixed(4), +maxZ.toFixed(4)],
        },
        hasNonIdentityNodeScale,
        extensionsUsed,
        extensionsRequired,
        materialCount: (gltf.materials ?? []).length,
        images,
        warnings,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error("[audit-glb] Error:", err.message);
  process.exit(1);
});
