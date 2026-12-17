import './styles.css';
import { EcoChainApp } from './game/app';

function boot(): void {
  try {
    const app = new EcoChainApp();
    const bootScreen = document.getElementById('boot-screen');
    if (bootScreen) {
      bootScreen.classList.add('boot-leaving');
      window.setTimeout(() => bootScreen.remove(), 320);
    }
    window.addEventListener('beforeunload', () => app.dispose(), { once: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    document.body.innerHTML = '';
    const errorRoot = document.createElement('div');
    errorRoot.className = 'fatal-error';
    errorRoot.innerHTML = `
      <div class="fatal-error-card">
        <span class="fatal-leaf">EcoChain</span>
        <h1>The island could not wake</h1>
        <p>Something went wrong while starting the simulation.</p>
        <code></code>
        <button type="button" onclick="window.location.reload()">Try again</button>
      </div>
    `;
    const code = errorRoot.querySelector('code');
    if (code) code.textContent = message;
    document.body.append(errorRoot);
    console.error(error);
  }
}

boot();
