/**
 * End-to-end tests of the Try Demo flow through the real App, AuthContext and Onboarding.
 *
 * Firebase is unconfigured (auth = null) and cloudSync / geminiService are replaced with
 * spies, so these tests also prove the demo never reaches Firestore or the AI proxy.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

vi.mock('motion/react', async () => {
  const React = await import('react');
  const strip = ({ initial, animate, exit, transition, layout, whileTap, whileHover, ...rest }: any) => rest;
  // One component per tag, so re-renders update elements instead of remounting them.
  const cache: Record<string, any> = {};
  const motion = new Proxy({}, {
    get: (_t, tag: string) => (cache[tag] ??= (props: any) => React.createElement(tag, strip(props))),
  });
  return { motion, AnimatePresence: ({ children }: any) => React.createElement(React.Fragment, null, children) };
});

vi.mock('./services/firebase', () => ({
  auth: null, db: null, storage: null,
  signInWithGoogle: vi.fn(), loginWithEmail: vi.fn(), registerWithEmail: vi.fn(),
}));

vi.mock('./services/cloudSync', () => {
  const spies = {
    uploadPlantImage: vi.fn(), syncPlantToCloud: vi.fn(), addGrowthMilestone: vi.fn(),
    subscribeToGrowthLog: vi.fn(), deletePlantFromCloud: vi.fn(), subscribeToPlants: vi.fn(),
  };
  (globalThis as any).__demoCloudSpies = spies;
  return spies;
});

vi.mock('./services/geminiService', () => {
  const spies = { identifyPlant: vi.fn(), reanalyzeWithCorrectName: vi.fn(), analyzeGrowth: vi.fn() };
  (globalThis as any).__demoAiSpies = spies;
  return spies;
});

import App from './App';

const cloudSpies = () => Object.values((globalThis as any).__demoCloudSpies) as ReturnType<typeof vi.fn>[];
const aiSpies = () => Object.values((globalThis as any).__demoAiSpies) as ReturnType<typeof vi.fn>[];

const expectNoBackendCalls = () => {
  for (const spy of [...cloudSpies(), ...aiSpies()]) expect(spy).not.toHaveBeenCalled();
};

describe('Try Demo', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => fetchSpy.mockRestore());

  it('opens a sample garden from the sign-in screen without an account', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /try the demo/i }));

    expect(screen.getByText('My Garden')).toBeInTheDocument();
    expect(screen.getByText('Swiss Cheese Plant')).toBeInTheDocument();
    expect(screen.getByText('Sweet Basil')).toBeInTheDocument();
    expect(screen.getByText(/nothing is saved/i)).toBeInTheDocument();
    expectNoBackendCalls();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows care schedule, health notes and growth photos on a sample plant', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /try the demo/i }));
    fireEvent.click(screen.getByText('Swiss Cheese Plant'));

    expect(screen.getByText('Growth Journey')).toBeInTheDocument();
    expect(screen.getAllByAltText('Growth milestone')).toHaveLength(2);
    expect(screen.getByText('Bright, indirect light')).toBeInTheDocument();
    expect(screen.getAllByText(/new leaf unfurling/i).length).toBeGreaterThan(0);
    expectNoBackendCalls();
  });

  it('records care in memory only', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /try the demo/i }));
    fireEvent.click(screen.getByText('Sweet Basil'));
    expect(screen.getByText('Next: Needs water today')).toBeInTheDocument();

    const history = screen.getByText('Care History').closest('div')!.parentElement!;
    const before = within(history).getAllByText('watering').length;
    fireEvent.click(screen.getByText('I Watered'));
    await waitFor(() => expect(within(history).getAllByText('watering').length).toBe(before + 1));
    expect(screen.queryByText('Next: Needs water today')).not.toBeInTheDocument();
    expectNoBackendCalls();
  });

  it('can be opened straight from a ?demo link', () => {
    window.history.replaceState(null, '', '/?demo');
    render(<App />);
    expect(screen.getByText('Swiss Cheese Plant')).toBeInTheDocument();
  });

  it('returns to the sign-in screen when the visitor leaves the demo', async () => {
    window.history.replaceState(null, '', '/?demo');
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /sign up/i }));
    expect(await screen.findByRole('button', { name: /try the demo/i })).toBeInTheDocument();
    expect(window.location.search).toBe('');
    expectNoBackendCalls();
  });

  it('offers Exit Demo instead of account deletion in Settings', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /try the demo/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

    expect(screen.getByText('Demo Gardener')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /exit demo/i })).toBeInTheDocument();
    expect(screen.queryByText(/delete my account/i)).not.toBeInTheDocument();
  });

  it('does not touch the real reminder settings', () => {
    localStorage.setItem('plant-patrol-notifications', 'false');
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /try the demo/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByLabelText(/toggle watering reminders/i));
    expect(localStorage.getItem('plant-patrol-notifications')).toBe('false');
  });
});
