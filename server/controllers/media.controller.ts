import type { Request, Response } from "express";
import { z } from "zod";

import { authorizedMedia, uploadMedia } from "../application/media-service.js";
import { mediaInput } from "../validation.js";

export const mediaController = {
  async upload(req: Request, res: Response) {
    const { dataUrl, name, signature } = mediaInput.parse(req.body);
    res
      .status(201)
      .json({ media: await uploadMedia(req.user!, dataUrl, name, signature) });
  },
  async get(req: Request, res: Response) {
    const id = z.string().uuid().parse(req.params.id);
    const media = await authorizedMedia(req.user!, id);
    // The bytes behind an ID never change. One week bounds how long a browser
    // keeps a photo after its user loses access to the record.
    res.setHeader("Cache-Control", "private, max-age=604800, immutable");
    res.type(media.mime).send(media.bytes);
  },
};
