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
});
