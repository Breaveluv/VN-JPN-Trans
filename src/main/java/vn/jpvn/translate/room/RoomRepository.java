package vn.jpvn.translate.room;

import org.springframework.data.mongodb.repository.MongoRepository;

public interface RoomRepository extends MongoRepository<RoomDocument, String> {}
