import { describe, expect, it } from 'vitest';
import { WalkSoundEngine } from './walkAudio';

describe('WalkSoundEngine (procedural Web Audio synth)', () => {
  it('starts muted by default and executes all cues safely without throwing in headless/Node environments', () => {
    const engine = new WalkSoundEngine();
    expect(engine.isMuted()).toBe(true);

    // Muted calls are safe no-ops
    expect(() => engine.playFootstep(false)).not.toThrow();
    expect(() => engine.playPortalWhoosh()).not.toThrow();
    expect(() => engine.playHoverTick()).not.toThrow();
    expect(() => engine.playModalCue(true)).not.toThrow();
    expect(() => engine.playLiftCue(true)).not.toThrow();

    // Unmuting in an environment without window.AudioContext degrades cleanly without errors
    engine.setMuted(false);
    expect(engine.isMuted()).toBe(false);
    expect(() => engine.playFootstep(true)).not.toThrow();
    expect(() => engine.playPortalWhoosh()).not.toThrow();
    expect(() => engine.playModalCue(false)).not.toThrow();
    expect(() => engine.dispose()).not.toThrow();
  });
});
