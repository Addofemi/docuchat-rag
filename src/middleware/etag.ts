import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

export function conditionalGet(cacheControl = 'private, no-cache') {
  return (req: Request, res: Response, next: NextFunction) => {
    const originalJson = res.json.bind(res);

    res.json = function (body: any) {
      const content = JSON.stringify(body);
      const etag = `"${crypto
        .createHash('md5')
        .update(content)
        .digest('hex')}"`;

      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', cacheControl);

      const clientEtag = req.headers['if-none-match'];
      if (clientEtag === etag) {
        res.status(304).end();
        return res;
      }

      return originalJson(body);
    };

    next();
  };
}