// The packaged application uses its co-installed Luna service. Browser tests
// supply a mock LG bridge, never a second production endpoint or a proxy server.
function call(method, parameters) {
  return new Promise((resolve,reject) => {
    const error = text => reject(new Error(text || 'The Watched service is unavailable.'));
    const timer = setTimeout(() => error('Watched took too long to respond.'),36000);
    try {
      window.webOS.service.request('luna://cx.watched.webos.api',{
        method,parameters,
        onSuccess(result) {clearTimeout(timer);resolve(result);},
        onFailure(result) {clearTimeout(timer);error(result?.errorText);}
      });
    } catch {
      clearTimeout(timer);
      error('Install the complete Watched package on your TV.');
    }
  });
}
async function read(method, parameters) {
  let part=await call(method,parameters);
  const {status,headers}=part, parts=[part.body];
  while (part.more) {
    part=await call('next',{id:part.more});
    parts.push(part.body);
  }
  return {status,headers,body:parts.join('')};
}
export const transport = options => read('request',options);
export const resolveStream = options => read('provider',options);
