// Runs in Max's js object. The Node process is started only by the server track.
outlets = 3;

var harp = false;
var state = 'idle';
var deadline = new Task(onTimeout, this);

function show(message) {
    outlet(1, 'set', message);
}

function reset() {
    outlet(2, state === 'running' || state === 'stopping' ? 1 : 0);
}

function arm(milliseconds) {
    deadline.cancel();
    deadline.schedule(milliseconds);
}

function start() {
    if (harp || state !== 'idle') return;
    state = 'loading';
    show('Starting Wi-Fi receiver…');
    arm(6500);
    outlet(0, 'script', 'start');
}

function shutDown() {
    reset();
    state = 'closing';
    arm(2500);
    outlet(0, 'script', 'stop');
}

function stop() {
    if (state === 'idle' || state === 'stopping' || state === 'closing') return;
    show(harp ? 'Harp receiver ready' : 'Stopped');
    if (state === 'running') {
        state = 'stopping';
        arm(2000);
        outlet(0, 'stop');
    } else {
        shutDown();
    }
}

function allow() {
    if (!harp && state === 'running') outlet(0, 'allow');
}

function reset_pairing() {
    if (!harp && state === 'running') outlet(0, 'reset_pairing');
}

function role(value) {
    var next = value === 1;
    if (harp === next) return;
    harp = next;
    if (harp) stop();
    if (state === 'idle' || harp) show(harp ? 'Harp receiver ready' : 'Press Start to open a Wi-Fi session');
}

function ready() {
    if (state !== 'loading') return;
    state = 'binding';
    outlet(0, 'start');
}

function lifecycle(phase, result) {
    if (phase === 'terminated' && state !== 'idle') {
        if (state !== 'closing' && state !== 'stopping') {
            show('Node for Max stopped. Open Max Console, then try Start.');
        }
        if (state !== 'closing') reset();
        deadline.cancel();
        state = 'idle';
    } else if (phase === 'start' && result === 'error' && state === 'loading') {
        deadline.cancel();
        show('Node for Max could not start. Open Max Console.');
        reset();
        state = 'idle';
    } else if (phase === 'loadend' && result === 'error' && state === 'loading') {
        fault('Node for Max could not load the receiver. Open Max Console.');
    }
}

function server(value) {
    if (value === 1 && state === 'binding') {
        deadline.cancel();
        state = 'running';
    } else if (value === 0 && state === 'stopping') {
        shutDown();
    }
}

function status(message) {
    if (state === 'binding' || state === 'running') show(message);
}

function fault(message) {
    if (state === 'closing' || state === 'idle') return;
    show(message);
    post('webchordus Wi-Fi: ' + message + '\n');
    shutDown();
}

function onTimeout() {
    if (state === 'closing') {
        state = 'idle';
    } else if (state === 'stopping') {
        shutDown();
    } else {
        fault('Receiver did not respond. Open Max Console, then try Start.');
    }
}
onTimeout.local = 1;

function lost() {
    fault('Receiver stopped responding. Open Max Console, then try Start.');
}
