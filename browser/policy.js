// Runs in the extension and the isolated world. No page code is invoked.
;(()=>{
  const privateArea=/(?:^|[/.#_?=&-])(?:log[-_]?in|sign[-_]?in|register|passport|auth|oauth2?|sso|password|reset[-_]?password|account|credentials?|wallet|checkout|billing|payments?|pay|cashier|bank(?:ing)?|trade|orders?|cart|mail|webmail|inbox|dm|messages?|whisper|chat|settings|private|tokens?|profile|admin|dashboard|myaccount|verify|alipay|paypal|onlinebank|mybank)(?:[/.#_?=&-]|$)|(?:密码|登录|支付|结算|银行卡|私信|收件箱|订单)/i
  const secrets=/(?:^|[?#&])(?:access_token|token|code|auth|password|secret|key|session|sid|jwt|api[_-]?key|ticket|signature)=/i
  // Relaxed mode is opted in on the desktop. The extension can start its
  // event watcher before it knows the setting, but extraction always checks
  // the live setting, the URL, the document and the site override.
  const coreHost=/(?:^|\.)(?:accounts\.google\.com|mail\.google\.com|outlook\.(?:com|office\.com|live\.com)|message\.bilibili\.com|web\.whatsapp\.com|web\.telegram\.org|bankofamerica\.com|paypal\.com|alipay\.com)$|(?:^|\.)(?:passport|auth|accounts-login|sso|wallet|cashier|webmail|bank|onlinebank|banking|healthportal|patient|pay|billing)\.|\.bank\.?$/i
  const coreRoute=/(?:^|[\/#])(?:log[-_]?in|sign[-_]?in|passport|oauth2?|sso|auth|passwords?|reset[-_]?password|credentials?|checkout|payments?|cashier|pay|banking|onlinebank|inbox|webmail|private-messages|whisper|api[-_]?keys?|access[-_]?tokens?|payment-methods|medical[-_]?records|登录|登录验证|支付|结算|银行卡|私信|收件箱|\.env(?:\.\w+)?)(?:[\/#?&]|$)/i
  const coreQuery=/(?:^|[?#&])(?:access_token|token|auth|password|secret|session|jwt|api[_-]?key|signature|refresh_token)=|(?:^|[?#&])(?:code|key|sid|ticket)=[^&#]{12,}/i
  function check(href,auto=false,relaxed=false){
    let url
    try{url=new URL(href)}catch{return 'unavailable'}
    if(!['http:','https:'].includes(url.protocol))return 'unavailable'
    const host=url.hostname
    if(!host || url.username || url.password || /^(?:chromewebstore\.google\.com|chrome\.google\.com|microsoftedge\.microsoft\.com)$/.test(host) ||
       /\.(?:invalid|onion)\.?$|\.$/i.test(host))return 'unavailable'
    if(!relaxed && (!host.includes('.') || /^(?:\d{1,3}\.){3}\d{1,3}$|\.(?:localhost|local|internal|lan|home|corp|bank)\.?$/i.test(host)))
       return 'unavailable'
    let route
    try{route=decodeURIComponent(host+url.pathname+url.hash)}catch{return 'sensitive'}
    if(relaxed)return coreHost.test(host)||coreRoute.test(route)||coreQuery.test(url.search+url.hash)?'sensitive':''
    if(privateArea.test(route)||secrets.test(url.search+url.hash)||
       /(?:^|\.)(?:mail\.google\.com|outlook\.(?:com|office\.com|live\.com)|docs\.google\.com|calendar\.google\.com|drive\.google\.com|icloud\.com|keep\.google\.com|chatgpt\.com|claude\.ai|web\.whatsapp\.com|web\.telegram\.org|discord\.com|feishu\.cn|notion\.so|slack\.com|teams\.microsoft\.com|docs\.qq\.com|work\.weixin\.qq\.com|bankofamerica\.com|accounts\.google\.com)$/i.test(host))return 'sensitive'
    if(/(?:^|[/.])(?:secure|vault|auth|sso|pay|bank|banking|wallet|intranet|webmail|calendar|contacts|messenger|console|patient|healthportal|billing)\./i.test(host) ||
       /\/(?:settings\/)?(?:security|api[-_]?keys?|access[-_]?tokens?|notifications|personal|manage|my[-_]?orders|medical[-_]?records|payment-methods)(?:[/?#]|$)/i.test(route) ||
       /(?:^|\.)github\.com$/i.test(host) && /^\/(?:settings|notifications|orgs\/[^/]+\/settings)/.test(url.pathname))return 'sensitive'
    if(auto && url.port)return 'onlyHttps'
    return ''
  }
  function site(href,relaxed=false){
    if(check(href,true,relaxed))return ''
    const url=new URL(href)
    // URL match patterns omit ports. A site override covers all ports on
    // this hostname; navigation and the document ID are checked separately.
    return url.protocol+'//'+url.hostname
  }
  function secret(text,relaxed=false){
    if(relaxed){
      // A public contact address or an ordinary numeric video ID isn't a
      // credential. Keep the strong signatures and labelled private fields.
      return /-----BEGIN [A-Z ]*PRIVATE KEY-----|\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\b(?:sk-|ghp_|xox[bpa]-)[\w-]{12,}|Bearer\s+[\w.-]{12,}|(?:otp|pass(?:word|code)|api[_ -]?key|access[_ -]?token|secret|cvv|cvc|密码|验证码|身份证号|银行卡号)\s*[:：=为是]\s*\S{3,}|https?:\/\/[^\s]*[?&](?:access_token|token|auth|password|signature|secret)=/i.test(text)
    }
    if(/-----BEGIN [A-Z ]*PRIVATE KEY-----|\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\b(?:\d[ -]?){13,19}\b|\b\d{17}[\dXx]\b|(?:收件人|收货地址|银行卡|支付密码|登录密码|就诊人|身份证号)\s*[:：]/.test(text))return true

    return /(?:\b(?:otp|password|passcode|secret|authorization|api[_ -]?key|access[_ -]?token|cookie|cvv|cvc)\s*[:=]|\b(?:sk-|ghp_|xox[bpa]-)[\w-]{12,}|Bearer\s+[\w.-]{12,}|(?:密码|验证码|银行卡号|身份证号)\s*[:：为是\d]|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:^|\D)(?:(?:\d[ -]?){14,19}|1[3-9]\d{9})(?:$|\D)|https?:\/\/[^\s]*[?&](?:token|key|code|sid|auth|password|signature)=)/i.test(text)
  }
  globalThis.SuzuPolicy={check,site,secret}
})()
