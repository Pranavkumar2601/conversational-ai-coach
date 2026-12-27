export function backendSocketUrl(path:string):URL {
    const url = new URL(path,window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss' : 'ws';
    return url;
}