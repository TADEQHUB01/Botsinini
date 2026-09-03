const { spawn } = require('child_process');

function arrancar() {
    const hora = new Date().toLocaleTimeString('es-MX', { hour12: false });
    console.log(`\n[${hora}] Arrancando bot...`);
    const child = spawn(process.execPath, ['--use-system-ca', 'bot.js'], {
        cwd: __dirname,
        stdio: 'inherit',
        windowsHide: true
    });
    child.on('exit', (code) => {
        const t = new Date().toLocaleTimeString('es-MX', { hour12: false });
        console.log(`[${t}] Bot se detuvo (código ${code}). Reintento en 8s...`);
        setTimeout(arrancar, 8000);
    });
}

arrancar();
