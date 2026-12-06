var currentUrl = window.location.href;
root = currentUrl.split("/").slice(0, 3).join("/");

var radioButton = document.getElementById("radioPlayer")
var radioEmoji = document.getElementById("radioEmoji")

var currentSong = "";

var muted=true
var first=true
var loaded=false
var songsDataJson = `${root}/radio/song_data.json`;
var songData;
var songs;
let audio;

let currentSongIndex;
let secondsThroughSong = 0;

let currentSeed;

function seeder(str) {
    str = String(str);
    let h1 = 1779033703, h2 = 3144134277,
        h3 = 1013904242, h4 = 2773480762;
    for (let i = 0, k; i < str.length; i++) {
        k = str.charCodeAt(i);
        h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
        h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
        h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
        h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
    h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
    h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    h1 ^= (h2 ^ h3 ^ h4), h2 ^= h1, h3 ^= h1, h4 ^= h1;
    return [h1>>>0, h2>>>0, h3>>>0, h4>>>0];
}

function splitmix32(a) {
    return function() {
      a |= 0;
      a = a + 0x9e3779b9 | 0;
      let t = a ^ a >>> 16;
      t = Math.imul(t, 0x21f0aaad);
      t = t ^ t >>> 15;
      t = Math.imul(t, 0x735a2d97);
      return ((t = t ^ t >>> 15) >>> 0) / 4294967296;
     }
   }

async function fetchSongData() {
    try {
        const response = await fetch(songsDataJson);
        songData = await response.json();

        // shuffle songs based on day
        const now = new Date();
        var seed = seeder(now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate());
        var rand = splitmix32(seed[0]);
        let randomNumbers = Array.from({length: songData.songs.length}, (_, i) => rand());
        const shuffledSongs = songData.songs.sort((a, b) => randomNumbers[songData.songs.indexOf(a)] - randomNumbers[songData.songs.indexOf(b)]);

        songData.songs = shuffledSongs;
        console.log(songData.songs);
        // You can now use song_data in your code
    } catch (error) {
        console.error('Error:', error);
    }
}



var songDataReady = fetchSongData();


// where the station is right now: which song, and how far into it
function radioPosition() {
    const songs = songData.songs;
    const elapsed = (Date.now() / 1000) % songData.total_duration;
    let cumulativeDuration = 0;
    for (let i = 0; i < songs.length; i++) {
        cumulativeDuration += songs[i].duration;
        if (elapsed < cumulativeDuration) {
            return { index: i, seconds: elapsed - (cumulativeDuration - songs[i].duration) };
        }
    }
    return { index: 0, seconds: 0 };
}

function songUrl(index) {
    return `${root}/radio/songs/${encodeURIComponent(songData.songs[index].filename)}`;
}

// the radio stays on across pages in this tab: each page remembers it and
// turns it back on at the live position
var RADIO_ON_KEY = 'radioOn';
function rememberRadio(on) {
    try { sessionStorage.setItem(RADIO_ON_KEY, on ? '1' : '0'); } catch (e) {}
}
function radioWasOn() {
    try { return sessionStorage.getItem(RADIO_ON_KEY) === '1'; } catch (e) { return false; }
}

// true while the click that resumed playback is still being handled, so the
// same click on the radio button doesn't also mute it
let resumingClick = false;

async function playRadio(){
    if (resumingClick) {
        return;
    }
    if (!first){
        // works while the first song is still loading, too
        mute_unmute();
        return;
    }
    turnOnRadio();
}

async function turnOnRadio() {
    first=false;
    // one audio element for every song: once it has played, it can go on to
    // the next song without another tap
    audio = new Audio();
    audio.preload = "auto";
    mute_unmute();
    // a tap before the song list arrived waits for it instead of being dropped
    if (!songData) {
        await songDataReady;
    }
    if (!songData){
        console.log("No song data")
        return;
    }
    startRadio();
}

function startRadio() {
    // the audio element streams the song, so playback starts after a few
    // seconds of it have arrived rather than after the whole file
    const position = radioPosition();
    currentSongIndex = position.index;
    audio.addEventListener('loadedmetadata', function () {
        // jump to the live spot once loading is done, so the time it took doesn't put us behind
        const now = radioPosition();
        if (now.index === currentSongIndex) {
            audio.currentTime = now.seconds;
        }
    }, { once: true });
    audio.addEventListener('playing', function () { loaded = true; });
    audio.addEventListener('ended', function () {
        playSong((currentSongIndex + 1) % songData.songs.length, 0);
    });
    playSong(currentSongIndex, position.seconds);
}

function playSong(index, startTime) {
    currentSongIndex = index;
    currentSong = songData.songs[index].filename;
    if (!muted) {
        radioButton.setAttribute('data-tooltip', currentSong);
    }
    // #t= asks the browser to start fetching from that point in the song
    audio.src = songUrl(index) + (startTime > 0 ? `#t=${startTime.toFixed(1)}` : "");
    playOrWait();
}

function playOrWait() {
    audio.play().catch(function (error) {
        if (error.name === 'NotAllowedError') {
            // the browser wants a tap before this page plays sound
            resumeOnFirstInteraction();
        } else {
            console.error('Error playing file:', error);
        }
    });
}

function resumeOnFirstInteraction() {
    function resume() {
        document.removeEventListener('click', resume, true);
        document.removeEventListener('keydown', resume, true);
        resumingClick = true;
        setTimeout(function () { resumingClick = false; }, 0);
        // time has passed since the page loaded, so catch up with the station
        const now = radioPosition();
        if (now.index === currentSongIndex) {
            audio.currentTime = now.seconds;
            playOrWait();
        } else {
            playSong(now.index, now.seconds);
        }
    }
    document.addEventListener('click', resume, true);
    document.addEventListener('keydown', resume, true);
}

async function mute_unmute(){
        if (muted){
            unmute();
            muted=false;
        }
        else {
            mute();
            muted=true;
        }
    }

function unmute(){
    audio.muted = false;
    radioEmoji.innerHTML = "📻🔊"
    radioButton.setAttribute('data-tooltip', currentSong);
    rememberRadio(true);
}

function mute(){
    audio.muted = true;
    radioEmoji.innerHTML = "📻🔇"
    radioButton.setAttribute('data-tooltip', "Unmute Me!");
    rememberRadio(false);
}

if (radioWasOn()) {
    turnOnRadio();
}
