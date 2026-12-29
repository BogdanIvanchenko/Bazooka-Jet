/**
 * What draws the picture. Laptops often have two graphics chips, and browsers on Windows may take the weak one that
 * is built into the processor, whatever the game asks for. A game can only find out and tell the player.
 */
export interface Card {
  name: string; // '' if the browser doesn't tell
  kind: 'card' | 'built-in' | 'none'; // a graphics card, or nothing known against it; a chip in the processor; no graphics chip at all
}

/** From what the browser says, like "ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)". */
export function cardFrom(text: string): Card {
  const name = text.replace(/^ANGLE \([^,]*, /, '').replace(/^ANGLE Metal Renderer: /, '').replace(/( \(0x| Direct3D|, (OpenGL|Vulkan|Unspecified|D3D|or similar)|\/PCIe).*$/, '').replace(/\((R|TM)\)/gi, '').replace(/^Mesa /, '').replace(/\s+/g, ' ').trim();
  if (/swiftshader|basic render|llvmpipe|softpipe/i.test(text)) return { name, kind: 'none' };
  const own = /\bArc (Pro )?[AB]\d{2,3}/i.test(name); // Intel makes real cards too
  const intel = /\bIntel\b/i.test(name) && !own;
  // "Radeon Graphics", "Radeon Vega 8 Graphics", "Radeon 780M Graphics"; real cards are called "Radeon RX 6700M" or "Radeon RX Vega 56"
  const amd = /\bRadeon( R\d| \d{3}M|( RX)? Vega \d{1,2})?( Graphics)$|\bRadeon( \d{3}M|( RX)? Vega \d{1,2})$/i.test(name) && !/\bVega (56|64)\b/i.test(name);
  return { name, kind: intel || amd ? 'built-in' : 'card' };
}

export function cardOf(gl: WebGLRenderingContext | WebGL2RenderingContext): Card {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return cardFrom(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ''));
}
