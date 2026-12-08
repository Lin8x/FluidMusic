import { describe, expect, it } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { Intro, introSeen, markIntroSeen } from './Intro';

function mount(node: preact.ComponentChild): HTMLElement {
  const root = document.createElement('div');
  document.body.innerHTML = '';
  document.body.appendChild(root);
  act(() => render(node, root));
  return root;
}

describe('Intro', () => {
  it('moves between scenes with the keyboard and is marked seen when skipped', () => {
    markIntroSeen(false);
    let done = false;
    const root = mount(<Intro onDone={() => (done = true)} />);
    expect(root.querySelector('.hero-word')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    });
    expect(root.querySelector('.inp-card')).not.toBeNull();
    act(() => (root.querySelector('.intro-skip') as HTMLButtonElement).click());
    expect(done).toBe(true);
    expect(introSeen()).toBe(true);
  });

  it('never moves on by itself, and Next on the last scene finishes', async () => {
    markIntroSeen(false);
    let done = false;
    const root = mount(<Intro onDone={() => (done = true)} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(root.querySelector('.intro-count')?.textContent).toContain('1 /');
    const next = () => act(() => (root.querySelector('.intro-arrow[aria-label=Next], .intro-arrow[aria-label=Finish]') as HTMLButtonElement).click());
    for (let i = 0; i < 11; i++) next();
    expect(root.querySelector('.intro-count')?.textContent).toContain('12 / 12');
    expect(done).toBe(false);
    next();
    expect(done).toBe(true);
  });
});
