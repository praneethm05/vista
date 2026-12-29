import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

// jsdom has no <dialog> behaviour, layout or scrolling yet.
HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
window.scrollTo = () => {};
Element.prototype.scrollIntoView = () => {};

vi.mock('@clerk/clerk-react', async () => (await import('./clerk')).clerk);
afterEach(cleanup);
