// Runs in the extension and the isolated world. No page code is invoked.
;(()=>{
  const privateArea=/(?:^|[/.#_?=&-])(?:log[-_]?in|sign[-_]?in|register|passport|auth|oauth2?|sso|password|reset[-_]?password|account|credentials?|wallet|checkout|billing|payments?|pay|cashier|bank(?:ing)?|trade|orders?|cart|mail|webmail|inbox|dm|messages?|whisper|chat|settings|security|private|tokens?|profile|admin|studio|dashboard|myaccount|verify|alipay|paypal|onlinebank|mybank)(?:[/.#_?=&-]|$)|(?:密码|登录|支付|结算|银行卡|私信|收件箱|订单)/i
  const secrets=/(?:^|[?#&])(?:access_token|token|code|auth|password|secret|key|session|sid|jwt|api[_-]?key|ticket|signature)=/i
  function check(href,auto=false){
    let url
    try{url=new URL(href)}catch{return 'unavailable'}
    if(!['http:','https:'].includes(url.protocol))return 'unavailable'
    const host=url.hostname
    if(!host.includes('.') || /^(?:\d{1,3}\.){3}\d{1,3}$|\.(?:localhost|local|internal|lan|home|corp|onion|bank|invalid)\.?$|\.$/i.test(host) ||
       url.username || url.password || /^(?:chromewebstore\.google\.com|chrome\.google\.com|microsoftedge\.microsoft\.com)$/.test(host))
       return 'unavailable'
    let route
    try{route=decodeURIComponent(host+url.pathname+url.hash)}catch{return 'sensitive'}
    if(privateArea.test(route)||secrets.test(url.search+url.hash)||
       /(?:^|\.)(?:mail\.google\.com|outlook\.(?:com|office\.com|live\.com)|docs\.google\.com|drive\.google\.com|icloud\.com|keep\.google\.com|chatgpt\.com|claude\.ai|web\.whatsapp\.com|web\.telegram\.org|discord\.com|feishu\.cn|notion\.so|bankofamerica\.com|accounts\.google\.com)$/i.test(host))return 'sensitive'
    if(auto && (url.protocol!=='https:' || url.port))return 'onlyHttps'
    return ''
  }
  function site(href){
    if(check(href,true))return ''
    return new URL(href).origin
  }
  function secret(text){
    return /(?:\b(?:otp|password|passcode|secret|authorization|api[_ -]?key|access[_ -]?token|cookie|cvv|cvc)\s*[:=]|\b(?:sk-|ghp_|xox[bpa]-)[\w-]{12,}|Bearer\s+[\w.-]{12,}|(?:密码|验证码|银行卡号|身份证号)\s*[:：为是\d]|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:^|\D)(?:(?:\d[ -]?){14,19}|1[3-9]\d{9})(?:$|\D)|https?:\/\/[^\s]*[?&](?:token|key|code|sid|auth|password|signature)=)/i.test(text)
  }
  globalThis.SuzuPolicy={check,site,secret}
})()
