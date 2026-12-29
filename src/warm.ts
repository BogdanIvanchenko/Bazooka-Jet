import type * as THREE from 'three';

/**
 * Gets the graphics card ready. The browser has to translate every shader, which takes up to 25 seconds the first time
 * on a computer, as the game waits for one before it asks for the next. Here it asks for all of them at once, so that
 * they are translated side by side, in the background. `draw` should show everything that will ever be seen; it is only
 * played through, and nothing gets drawn.
 */
export function warmUp(renderer: THREE.WebGLRenderer, draw: () => void) {
  const gl = renderer.getContext() as WebGL2RenderingContext, parallel = gl.getExtension('KHR_parallel_shader_compile'), used = new Set<THREE.Material>(), programs: WebGLProgram[] = [];
  const stop = () => {};
  const real = { link: gl.linkProgram, ask: gl.getProgramParameter, render: renderer.renderBufferDirect, check: renderer.debug.checkShaderErrors };
  const fake = {
    // all that would wait for a shader
    linkProgram(p: WebGLProgram) {
      real.link.call(gl, p);
      programs.push(p);
    },
    getProgramParameter: (p: WebGLProgram, what: number) => (what === gl.ACTIVE_UNIFORMS || what === gl.ACTIVE_ATTRIBUTES ? 0 : real.ask.call(gl, p, what)),
    useProgram: stop, drawElements: stop, drawArrays: stop, drawElementsInstanced: stop, drawArraysInstanced: stop, drawRangeElements: stop,
  };
  if (parallel) {
    Object.assign(gl, fake);
    renderer.debug.checkShaderErrors = false;
    renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      used.add(material);
      real.render.call(renderer, camera, scene, geometry, material, object, group);
    };
    try {
      draw();
    } finally {
      for (const k of Object.keys(fake)) delete (gl as unknown as Record<string, unknown>)[k];
      renderer.renderBufferDirect = real.render;
      renderer.debug.checkShaderErrors = real.check;
    }
  }
  return {
    count: programs.length,
    /** Waits until all are translated. Then they are asked for again, which is quick now. */
    async ready() {
      while (programs.some((p) => !gl.getProgramParameter(p, parallel!.COMPLETION_STATUS_KHR))) await new Promise((r) => setTimeout(r, 30));
      for (const m of used) m.dispose();
      renderer.resetState();
    },
  };
}
