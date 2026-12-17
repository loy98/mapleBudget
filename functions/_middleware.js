export function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.hostname === "www.maplemvpcalculator.com" && ["GET", "HEAD"].includes(request.method)) {
    url.hostname = "maplemvpcalculator.com";
    return Response.redirect(url.href, 301);
  }
  return next();
}
